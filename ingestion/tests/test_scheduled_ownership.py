"""D-265: scheduled ownership checks recover or skip without stopping operations.

Every held record here is written by the real writers: ``acquire_import`` (ImportSource's acquisition
through the acceptance Lambda) and ``take_over`` (IndexSource's acceptance). ``mark_draining`` stands in
for ImportSource's native MarkDraining update, the only other writer of the lock item.
"""
import unittest
from datetime import datetime, timedelta, timezone

from common.lock import EXECUTION_MISSING, DynamoSourceLock, InspectionFailed, SourceLocked
from tests.support.tables import EmptyValueMap, FakeControlTable

NOW = datetime(2026, 12, 2, 12, tzinfo=timezone.utc)
IMPORT_SECONDS, INDEX_SECONDS, DRAIN_SECONDS = 45000, 86400, 960  # 12 h + 30 min, 24 h, 960 s


def iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def execution(name: str, start: datetime, machine="ImportSource") -> dict:
    # Step Functions context times carry milliseconds; the lock stores whole seconds.
    return {"Name": name, "Id": f"arn:aws:states:eu-west-1:111111111111:execution:{machine}:{name}",
            "StartTime": start.strftime("%Y-%m-%dT%H:%M:%S.123Z")}


def never(*_):
    raise AssertionError("no inspection is needed")


class Ownership(unittest.TestCase):
    def setUp(self):
        self.table = FakeControlTable()
        self.lock = DynamoSourceLock(self.table, import_seconds=IMPORT_SECONDS, index_seconds=INDEX_SECONDS,
                                     drain_seconds=DRAIN_SECONDS)

    def held(self, source="gitlab") -> dict:
        return dict(self.table.items[f"lock#{source}"])

    def imported(self, name="old", start=NOW - timedelta(hours=14), source="gitlab") -> dict:
        """An import that acquired a free source at its start."""
        run = execution(name, start)
        self.assertTrue(self.lock.acquire_import(source, run, never, never, now=start))
        return run

    def indexed(self, import_name="old", start=NOW - timedelta(hours=13)) -> dict:
        """An import whose request IndexSource accepted at ``start``."""
        self.imported(import_name, start - timedelta(hours=1))
        run = execution(f"gitlab-{import_name}", start, machine="IndexSource")
        self.lock.take_over("gitlab", import_name, run, now=start)
        return run

    def mark_draining(self, until: datetime) -> None:
        self.table.items["lock#gitlab"].update({"draining": True, "drainUntil": iso(until)})

    def record_job(self, job_id: str) -> None:
        """Stands in for IndexSource's native RecordIndexJob (SET indexJobId, on the owner condition)."""
        self.table.items["lock#gitlab"]["indexJobId"] = job_id

    def schedule(self, status="FAILED", active=False, name="scheduled-2", source="gitlab") -> bool:
        return self.lock.acquire_import(source, execution(name, NOW), lambda _arn: status, lambda _job: active, now=NOW)


class TestAcquireImport(Ownership):
    def test_absent_record_acquires_fixed_import_and_handoff_ownership(self):
        self.assertTrue(self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), never, never, now=NOW))
        self.assertEqual(self.held(), {
            "pk": "lock#gitlab", "lockOwner": "import#scheduled-2", "acquiredAt": "2026-12-02T12:00:00Z",
            "executionArn": "arn:aws:states:eu-west-1:111111111111:execution:ImportSource:scheduled-2",
            "lockExpiresAt": "2026-12-03T00:30:00Z",  # start + 12 h + the 30 min queue handoff
        })

    def test_the_table_double_refuses_an_empty_value_map_like_dynamodb(self):
        # DynamoDB: "ExpressionAttributeValues must not be empty" (ValidationException), so every
        # writer must omit the argument when it has no values; the double enforces it suite-wide.
        with self.assertRaises(EmptyValueMap):
            self.table.put_item(Item={"pk": "lock#gitlab"}, ConditionExpression="attribute_not_exists(pk)",
                                ExpressionAttributeValues={})

    def test_repeated_acquisition_preserves_the_first_expiry(self):
        run = execution("scheduled-2", NOW)
        self.assertTrue(self.lock.acquire_import("gitlab", run, never, never, now=NOW))
        first = self.held()
        self.assertTrue(self.lock.acquire_import("gitlab", run, never, never, now=NOW + timedelta(minutes=5)))
        self.assertEqual(self.held(), first)

    def test_a_running_import_keeps_the_source(self):
        self.imported(start=NOW - timedelta(hours=1))
        self.assertFalse(self.schedule(status="RUNNING"))
        self.assertEqual(self.held()["lockOwner"], "import#old")

    def test_a_running_index_execution_skips_even_after_its_ownership_expired(self):
        self.indexed(start=NOW - timedelta(hours=30))
        self.assertLess(self.held()["lockExpiresAt"], iso(NOW))
        self.assertFalse(self.schedule(status="RUNNING", active=False))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")

    def test_a_redrive_pending_execution_is_not_terminated(self):
        self.indexed()
        self.assertFalse(self.schedule(status="PENDING_REDRIVE"))

    def test_a_record_without_the_current_fields_fails_loudly_and_is_kept(self):
        # Greenfield: no legacy format is read. A record nobody can inspect is never overwritten.
        self.table.items["lock#gitlab"] = {"pk": "lock#gitlab", "leaseOwner": "import#old",
                                           "leaseExpiresAt": "2999-01-01T00:00:00Z"}
        with self.assertRaises(KeyError):
            self.schedule()
        self.assertEqual(self.held()["leaseOwner"], "import#old")

    def test_sources_are_owned_independently(self):
        self.imported(source="confluence", start=NOW - timedelta(minutes=10))
        self.assertTrue(self.schedule(source="gitlab"))
        self.assertEqual(self.held("confluence")["lockOwner"], "import#old")
        self.assertEqual(self.held("gitlab")["lockOwner"], "import#scheduled-2")


class TestUncertainStartScheduledRecovery(Ownership):
    """Plan section 3: after the index execution ends, 1 complete Bedrock inspection decides. No 1-hour
    interval and no expiry of the 24-hour index ownership is required."""

    def test_terminated_index_with_no_active_job_recovers_before_its_ownership_expires(self):
        self.indexed()
        self.assertGreater(self.held()["lockExpiresAt"], iso(NOW))
        self.assertTrue(self.schedule(status="SUCCEEDED", active=False))
        self.assertEqual(self.held()["lockOwner"], "import#scheduled-2")

    def test_terminated_index_with_an_active_job_skips(self):
        self.indexed()
        self.assertFalse(self.schedule(status="FAILED", active=True))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")

    def test_a_failed_bedrock_inspection_skips(self):
        self.indexed()

        def unavailable(_job):
            raise InspectionFailed("ListIngestionJobs failed")
        self.assertFalse(self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), lambda _: "FAILED",
                                                  unavailable, now=NOW))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")

    def test_a_failed_execution_inspection_skips(self):
        self.indexed()

        def unavailable(_arn):
            raise InspectionFailed("DescribeExecution failed")
        self.assertFalse(self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), unavailable, never, now=NOW))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")

    def test_the_index_execution_arn_is_inspected_not_the_import_arn(self):
        index_run = self.indexed()
        seen = []
        self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), lambda arn: seen.append(arn) or "RUNNING",
                                 never, now=NOW)
        self.assertEqual(seen, [index_run["Id"]])

    def test_a_coding_error_in_an_inspection_is_not_hidden(self):
        self.indexed()

        def broken(_arn):
            raise KeyError("status")
        with self.assertRaises(KeyError):
            self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), broken, never, now=NOW)
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")


class TestKnownIndexJob(Ownership):
    """Owner order 2026-12-02: RecordIndexJob saves the job id, so the check reads that 1 job; it lists the
    data source's active jobs only when no id was saved (the start was uncertain, or never happened)."""

    def inspected(self, active=False) -> tuple[bool, list]:
        seen = []
        acquired = self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), lambda _arn: "FAILED",
                                            lambda job: seen.append(job) or active, now=NOW)
        return acquired, seen

    def test_a_recorded_job_is_inspected_by_its_id_and_a_finished_job_recovers(self):
        self.indexed()
        self.record_job("JOB0000001")
        self.assertEqual(self.inspected(active=False), (True, ["JOB0000001"]))
        self.assertEqual(self.held()["lockOwner"], "import#scheduled-2")
        self.assertNotIn("indexJobId", self.held())  # the new import record starts without a job

    def test_a_recorded_job_that_still_runs_skips(self):
        self.indexed()
        self.record_job("JOB0000001")
        self.assertEqual(self.inspected(active=True), (False, ["JOB0000001"]))
        self.assertEqual(self.held()["indexJobId"], "JOB0000001")

    def test_without_a_recorded_job_the_active_jobs_are_listed(self):
        self.indexed()
        self.assertEqual(self.inspected(active=False), (True, [None]))


class TestExecutionNotYetVisible(Ownership):
    """DescribeExecution is eventually consistent, so ExecutionDoesNotExist can describe an execution that has
    just started. It proves an end only after the record's expiry: every execution ends by then (timeout)."""

    def test_an_index_execution_describe_cannot_find_keeps_the_source_until_its_expiry(self):
        self.indexed(start=NOW - timedelta(minutes=1))
        self.assertFalse(self.schedule(status=EXECUTION_MISSING, active=False))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")

    def test_a_missing_index_execution_after_its_expiry_has_ended(self):
        self.indexed(start=NOW - timedelta(hours=25))  # e.g. deleted 90 days after it closed
        self.assertTrue(self.schedule(status=EXECUTION_MISSING, active=False))

    def test_a_draining_import_describe_cannot_find_keeps_the_source_until_its_expiry(self):
        self.imported(start=NOW - timedelta(hours=2))
        self.mark_draining(until=NOW - timedelta(minutes=1))
        self.assertFalse(self.schedule(status=EXECUTION_MISSING))
        self.assertTrue(self.schedule(status="ABORTED"))

    def test_a_missing_import_after_its_expiry_and_drain_has_ended(self):
        self.imported(start=NOW - timedelta(hours=12, minutes=50))
        self.assertTrue(self.schedule(status=EXECUTION_MISSING))


class TestImportHandoffAndDrain(Ownership):
    def test_a_successful_import_keeps_its_queue_handoff_allowance(self):
        self.imported(start=NOW - timedelta(hours=11, minutes=50))  # expires at 12:40
        self.assertFalse(self.schedule(status="SUCCEEDED"))
        self.assertEqual(self.held()["lockOwner"], "import#old")

    def test_an_expired_import_waits_for_outstanding_lambda_writes(self):
        self.imported(start=NOW - timedelta(hours=12, minutes=40))  # expired at 11:50, + 960 s = 12:06
        self.assertFalse(self.schedule(status="TIMED_OUT"))

    def test_an_expired_import_recovers_after_the_writer_allowance(self):
        self.imported(start=NOW - timedelta(hours=12, minutes=50))  # expired at 11:40, + 960 s = 11:56
        self.assertTrue(self.schedule(status="TIMED_OUT"))

    def test_established_draining_recovers_before_the_original_expiry(self):
        self.imported(start=NOW - timedelta(hours=2))
        self.mark_draining(until=NOW - timedelta(minutes=1))
        self.assertTrue(self.schedule(status="TIMED_OUT"))

    def test_unfinished_draining_skips(self):
        self.imported(start=NOW - timedelta(hours=2))
        self.mark_draining(until=NOW + timedelta(minutes=5))
        self.assertFalse(self.schedule(status="TIMED_OUT"))

    def test_a_draining_owner_does_not_reacquire_its_own_source(self):
        run = self.imported(name="scheduled-2", start=NOW - timedelta(minutes=30))
        self.mark_draining(until=NOW + timedelta(minutes=5))
        self.assertFalse(self.lock.acquire_import("gitlab", run, never, never, now=NOW))


class TestAcquisitionRace(Ownership):
    def test_a_concurrent_recovery_wins_over_a_stale_inspection(self):
        self.indexed()

        def inspection(_job):  # another schedule recovers while this one inspects Bedrock
            self.assertTrue(self.lock.acquire_import("gitlab", execution("manual-3", NOW), lambda _: "FAILED",
                                                     lambda _job: False, now=NOW))
            return False
        self.assertFalse(self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), lambda _: "FAILED",
                                                  inspection, now=NOW))
        self.assertEqual(self.held()["lockOwner"], "import#manual-3")

    def test_a_concurrent_handoff_wins_over_a_stale_recovery(self):
        self.imported(start=NOW - timedelta(hours=12, minutes=50))

        def describe(_arn):  # the late request is accepted while this schedule inspects
            self.lock.take_over("gitlab", "old", execution("gitlab-old", NOW, machine="IndexSource"), now=NOW)
            return "SUCCEEDED"
        self.assertFalse(self.lock.acquire_import("gitlab", execution("scheduled-2", NOW), describe, never, now=NOW))
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")


class TestIndexAcceptance(Ownership):
    """Plan section 1: acceptance moves the same record to ``index#<run>``, records the IndexSource
    execution, and fixes the expiry at that execution's start + 24 h."""

    def test_near_timeout_handoff_is_accepted_within_the_queue_allowance(self):
        start = NOW - timedelta(hours=12)
        self.imported(start=start)  # the request is sent near hour 12; ownership lasts until 12:30
        index_start = start + timedelta(hours=12, minutes=20)
        index_run = execution("gitlab-old", index_start, machine="IndexSource")
        expires = self.lock.take_over("gitlab", "old", index_run, now=index_start + timedelta(seconds=3))
        self.assertEqual(expires, "2026-12-03T12:20:00Z")
        self.assertEqual(self.held(), {
            "pk": "lock#gitlab", "lockOwner": "index#gitlab-old", "executionArn": index_run["Id"],
            "lockExpiresAt": "2026-12-03T12:20:00Z", "acquiredAt": "2026-12-02T12:20:00Z",
        })

    def test_retries_keep_the_same_fixed_expiry(self):
        index_run = self.indexed()
        first = self.held()
        self.lock.take_over("gitlab", "old", index_run, now=NOW + timedelta(minutes=10))
        self.assertEqual(self.held(), first)

    def test_a_delayed_request_after_another_import_recovered_is_rejected_and_touches_nothing(self):
        self.imported(start=NOW - timedelta(hours=12, minutes=50))
        self.assertTrue(self.schedule(status="SUCCEEDED"))  # the handoff allowance and drain passed
        before = self.held()
        with self.assertRaises(SourceLocked):
            self.lock.take_over("gitlab", "old", execution("gitlab-old", NOW, machine="IndexSource"), now=NOW)
        self.assertEqual(self.held(), before)

    def test_a_request_for_a_released_source_is_rejected(self):
        with self.assertRaises(SourceLocked):
            self.lock.take_over("gitlab", "old", execution("gitlab-old", NOW, machine="IndexSource"), now=NOW)
        self.assertEqual(self.table.items, {})

    def test_a_second_index_execution_for_the_same_import_is_rejected(self):
        self.indexed()
        before = self.held()
        with self.assertRaises(SourceLocked):
            self.lock.take_over("gitlab", "old", execution("replay-1", NOW, machine="IndexSource"), now=NOW)
        self.assertEqual(self.held(), before)

    def test_an_expired_import_still_hands_over_when_nobody_recovered_the_source(self):
        # Nothing wrote after that import, so its request still describes the stored content.
        self.imported(start=NOW - timedelta(hours=13))
        self.lock.take_over("gitlab", "old", execution("gitlab-old", NOW, machine="IndexSource"), now=NOW)
        self.assertEqual(self.held()["lockOwner"], "index#gitlab-old")


if __name__ == "__main__":
    unittest.main()
