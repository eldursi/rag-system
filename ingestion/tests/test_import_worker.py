"""One project_or_space worker checks source ownership before acquiring its checkpoint claim."""
import json
import unittest
from types import SimpleNamespace

from common.lock import DynamoSourceLock, LockLost
from common.checkpoint_store import CheckpointConflict
from common.checkpoint_claim import CheckpointOwned, claim_checkpoint
from common.import_worker import import_batch
from datetime import datetime, timedelta, timezone

from gitlab_import.adapter import GitLabAdapter
from gitlab_import.models import Identifier
from tests.support.sources import FakeGitLab, gitlab_doc
from tests.support.stores import Store
from tests.support.tables import FakeControlTable


class Checkpoints:
    def __init__(self):
        self.body, self.etag, self.revision = None, None, 0

    def read(self, project_or_space):
        return self.body, self.etag

    def write(self, project_or_space, body, etag):
        if etag != self.etag:
            raise CheckpointConflict(project_or_space)
        self.revision += 1
        self.body, self.etag = body, str(self.revision)
        return self.etag


class Lock:
    def __init__(self, owner, draining=False):
        self.owner, self.draining = owner, draining

    def holder(self, source):
        return {'lockExpiresAt': '2999-01-01T00:00:00Z', 'lockOwner': self.owner, **({'draining': True} if self.draining else {})}


class Context:
    aws_request_id = 'worker-1'

    def get_remaining_time_in_millis(self):
        return 60000


class ScopeWorkerTest(unittest.TestCase):
    def setUp(self):
        self.checkpoints = Checkpoints()
        self.adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        self.wiring = SimpleNamespace(adapter=self.adapter, store=Store())
        self.event = {'source': 'gitlab', 'projectOrSpace': 'r', 'owner': 'import#run'}

    def run_worker(self, lock):
        return import_batch(self.event, Context(), 'gitlab', self.wiring, lock, self.checkpoints)

    def test_worker_returns_the_small_completed_import_contract(self):
        self.assertEqual(self.run_worker(Lock('import#run')),
                         {'status': 'complete', 'partial': False})
        self.assertIn('gitlab/r/a.md', self.wiring.store.objects)
        self.assertNotIn('claim', json.loads(self.checkpoints.body))

    def test_lost_source_lock_never_creates_a_claim(self):
        with self.assertRaises(LockLost):
            self.run_worker(Lock('import#other'))
        self.assertIsNone(self.checkpoints.body)
        self.assertEqual(self.wiring.store.objects, {})

    def test_a_draining_lock_never_creates_a_claim(self):
        # Spec 9.2: after a failed Map Run, ImportSource marks the lock draining before its drain and release.
        with self.assertRaises(LockLost):
            self.run_worker(Lock('import#run', draining=True))
        self.assertIsNone(self.checkpoints.body)
        self.assertEqual(self.wiring.store.objects, {})

    def test_an_expired_owner_never_creates_a_claim(self):
        # Plan section 6: workers check owner, expiry and draining before writes. This import's ownership
        # (start + 12 h 30 min) has ended, so a late call writes nothing, even though nobody took the source yet.
        start = datetime(2026, 12, 2, 3, tzinfo=timezone.utc)
        lock = DynamoSourceLock(FakeControlTable(), import_seconds=45000)
        run = {'Name': 'run', 'Id': 'arn:execution:run', 'StartTime': '2026-12-02T03:00:00.000Z'}
        self.assertTrue(lock.acquire_import('gitlab', run, None, None, now=start))
        with self.assertRaises(LockLost):
            import_batch(self.event, Context(), 'gitlab', self.wiring, lock, self.checkpoints,
                         now=start + timedelta(hours=12, minutes=30))
        self.assertIsNone(self.checkpoints.body)
        self.assertEqual(self.wiring.store.objects, {})
        out = import_batch(self.event, Context(), 'gitlab', self.wiring, lock, self.checkpoints,
                           now=start + timedelta(hours=12, minutes=29))
        self.assertEqual(out['status'], 'complete')

    def test_unconfigured_scope_never_creates_a_claim(self):
        self.event['projectOrSpace'] = 'other'
        with self.assertRaises(ValueError):
            self.run_worker(Lock('import#run'))
        self.assertIsNone(self.checkpoints.body)

    def test_wrong_source_never_creates_a_claim(self):
        self.event['source'] = 'confluence'
        with self.assertRaises(ValueError):
            self.run_worker(Lock('import#run'))
        self.assertIsNone(self.checkpoints.body)

    def test_existing_claim_fails_without_changing_it(self):
        claim_checkpoint(self.checkpoints, 'r', 'another-invocation', 'old')
        saved = self.checkpoints.body
        with self.assertRaises(CheckpointOwned):
            self.run_worker(Lock('import#run'))
        self.assertEqual(self.checkpoints.body, saved)
        self.assertEqual(self.wiring.store.objects, {})


class CrashAfterMetadata(Store):
    def __init__(self):
        super().__init__()
        self.crash = True

    def put(self, key, body):
        super().put(key, body)
        if self.crash and key.endswith('.metadata.json'):
            self.crash = False
            raise RuntimeError('killed after metadata write')


class ScopeRepairTest(unittest.TestCase):
    def test_repair_deletes_inflight_s3_objects_of_a_document_the_source_then_deleted(self):
        now = datetime(2026, 12, 2, tzinfo=timezone.utc)
        checkpoints, store = Checkpoints(), CrashAfterMetadata()
        event = {'source': 'gitlab', 'projectOrSpace': 'r', 'owner': 'import#run'}
        docs = [gitlab_doc('a.md', ids=(Identifier('route', '/x'),)), gitlab_doc('b.md')]
        wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab(docs)), store=store)
        with self.assertRaises(RuntimeError):
            import_batch(event, Context(), 'gitlab', wiring, Lock('import#run'), checkpoints, now=now)

        later = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab([gitlab_doc('b.md')])), store=store)
        out = import_batch(event, Context(), 'gitlab', later, Lock('import#run'), checkpoints, now=now + timedelta(hours=1))
        self.assertEqual(out, {'status': 'complete', 'partial': False})
        self.assertNotIn('gitlab/r/a.md', store.objects)
        self.assertIn('gitlab/r/b.md', store.objects)
        self.assertEqual(sorted(json.loads(checkpoints.body)['entries']), ['gitlab/r/b.md'])



class DrainsAfter:
    """A lock that ImportSource marks draining after ``checks`` owner checks (its Map Run failed meanwhile)."""

    def __init__(self, checks, store):
        self.left, self.store, self.puts_at_drain = checks, store, None

    def holder(self, source):
        self.left -= 1
        if self.left < 0 and self.puts_at_drain is None:
            self.puts_at_drain = len(self.store.puts)
        return {'lockExpiresAt': '2999-01-01T00:00:00Z', 'lockOwner': 'import#run', **({'draining': True} if self.left < 0 else {})}


class DrainingTest(unittest.TestCase):
    """Spec 9.2: a worker call already running when the lock turns draining stops at its next owner check."""

    def test_a_running_call_writes_nothing_after_the_lock_turns_draining(self):
        docs = [gitlab_doc(f'd{i}.md') for i in range(60)]  # 3 steps of 25
        store, checkpoints = Store(), Checkpoints()
        wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab(docs)), store=store)
        lock = DrainsAfter(checks=40, store=store)  # the lock turns draining during the first step
        with self.assertRaises(LockLost):
            import_batch({'source': 'gitlab', 'projectOrSpace': 'r', 'owner': 'import#run'}, Context(), 'gitlab',
                             wiring, lock, checkpoints)
        self.assertEqual(len(store.puts), lock.puts_at_drain)  # not 1 write after the first draining check
        written = {k for k in store.objects if k.endswith('.md')}
        checkpoint = json.loads(checkpoints.body)
        self.assertLess(len(written), 60)
        # Every written but unsaved body is in flight under the claim, so the next claimant repairs it (9.1.3).
        self.assertLessEqual(written - set(checkpoint['entries']), set(checkpoint['claim']['inFlight']))

    def test_a_late_call_after_the_release_or_a_takeover_writes_nothing(self):
        for holder in ({}, {'lockOwner': 'import#newer'}):
            with self.subTest(holder=holder):
                store, checkpoints = Store(), Checkpoints()
                wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab([gitlab_doc('a.md')])), store=store)
                lock = SimpleNamespace(holder=lambda _source, h=holder: h)
                with self.assertRaises(LockLost):
                    import_batch({'source': 'gitlab', 'projectOrSpace': 'r', 'owner': 'import#run'}, Context(), 'gitlab',
                                     wiring, lock, checkpoints)
                self.assertEqual((store.objects, checkpoints.body), ({}, None))


if __name__ == '__main__':
    unittest.main()
