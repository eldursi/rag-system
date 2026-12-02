"""One scope worker checks source ownership before acquiring its checkpoint claim."""
import json
import unittest
from types import SimpleNamespace

from common.lock import LockLost
from common.scope_checkpoint_store import CheckpointConflict
from common.scope_claim import claim_scope
from common.scope_worker import export_one_scope
from datetime import datetime, timedelta, timezone

from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Identifier
from tests.support.sources import FakeGitLab, gitlab_doc
from tests.support.stores import Exact, Store


class Checkpoints:
    def __init__(self):
        self.body, self.etag, self.revision = None, None, 0

    def read(self, scope):
        return self.body, self.etag

    def write(self, scope, body, etag):
        if etag != self.etag:
            raise CheckpointConflict(scope)
        self.revision += 1
        self.body, self.etag = body, str(self.revision)
        return self.etag


class Lock:
    def __init__(self, owner, draining=False):
        self.owner, self.draining = owner, draining

    def holder(self, source):
        return {'lockOwner': self.owner, **({'draining': True} if self.draining else {})}


class Context:
    aws_request_id = 'worker-1'

    def get_remaining_time_in_millis(self):
        return 60000


class ScopeWorkerTest(unittest.TestCase):
    def setUp(self):
        self.checkpoints = Checkpoints()
        self.adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        self.wiring = SimpleNamespace(adapter=self.adapter, store=Store(), exact=Exact())
        self.event = {'source': 'gitlab', 'scope': 'r', 'owner': 'export#run'}

    def run_worker(self, lock):
        return export_one_scope(self.event, Context(), 'gitlab', self.wiring, lock, self.checkpoints)

    def test_worker_exports_the_scope_and_reports_checkpoint_counts(self):
        self.assertEqual(self.run_worker(Lock('export#run')),
                         {'status': 'done', 'outcome': 'complete', 'heldBack': 0, 'stale': 0})
        self.assertIn('gitlab/r/a.md', self.wiring.store.objects)
        self.assertNotIn('claim', json.loads(self.checkpoints.body))

    def test_lost_source_lock_never_creates_a_claim(self):
        with self.assertRaises(LockLost):
            self.run_worker(Lock('export#other'))
        self.assertIsNone(self.checkpoints.body)
        self.assertEqual(self.wiring.store.objects, {})

    def test_a_draining_lock_never_creates_a_claim(self):
        # Spec 9.2: after a failed Map Run, ExportSource marks the lock draining before its drain and release.
        with self.assertRaises(LockLost):
            self.run_worker(Lock('export#run', draining=True))
        self.assertIsNone(self.checkpoints.body)
        self.assertEqual(self.wiring.store.objects, {})

    def test_unapproved_scope_never_creates_a_claim(self):
        self.event['scope'] = 'other'
        with self.assertRaises(ValueError):
            self.run_worker(Lock('export#run'))
        self.assertIsNone(self.checkpoints.body)

    def test_wrong_source_never_creates_a_claim(self):
        self.event['source'] = 'confluence'
        with self.assertRaises(ValueError):
            self.run_worker(Lock('export#run'))
        self.assertIsNone(self.checkpoints.body)

    def test_existing_scope_claim_returns_busy_without_changing_it(self):
        claim_scope(self.checkpoints, 'r', 'another-invocation', 'old')
        saved = self.checkpoints.body
        self.assertEqual(self.run_worker(Lock('export#run')), {'status': 'busy'})
        self.assertEqual(self.checkpoints.body, saved)
        self.assertEqual(self.wiring.store.objects, {})


class CrashAfterPut(Exact):
    """Puts the row, then the Lambda dies."""

    def put_identifier(self, identifier, document_key, origin):
        super().put_identifier(identifier, document_key, origin)
        raise RuntimeError('killed after the exact put')


class ScopeRepairTest(unittest.TestCase):
    def test_repair_deletes_an_in_flight_exact_row_of_a_document_the_source_then_deleted(self):
        now = datetime(2026, 12, 2, tzinfo=timezone.utc)
        checkpoints, store, exact = Checkpoints(), Store(), CrashAfterPut()
        event = {'source': 'gitlab', 'scope': 'r', 'owner': 'export#run'}
        docs = [gitlab_doc('a.md', ids=(Identifier('route', '/x'),)), gitlab_doc('b.md')]
        wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab(docs)), store=store, exact=exact)
        with self.assertRaises(RuntimeError):
            export_one_scope(event, Context(), 'gitlab', wiring, Lock('export#run'), checkpoints, now=now)
        self.assertEqual(len(exact.rows), 1)

        clean = Exact()
        clean.rows = dict(exact.rows)
        later = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab([gitlab_doc('b.md')])), store=store, exact=clean)
        out = export_one_scope(event, Context(), 'gitlab', later, Lock('export#run'), checkpoints, now=now + timedelta(hours=1))
        self.assertEqual((out['status'], out['outcome']), ('done', 'complete'))
        self.assertEqual(clean.rows, {})
        self.assertNotIn('gitlab/r/a.md', store.objects)
        self.assertIn('gitlab/r/b.md', store.objects)
        self.assertEqual(sorted(json.loads(checkpoints.body)['entries']), ['gitlab/r/b.md'])



class DrainsAfter:
    """A lock that ExportSource marks draining after ``checks`` owner checks (its Map Run failed meanwhile)."""

    def __init__(self, checks, store):
        self.left, self.store, self.puts_at_drain = checks, store, None

    def holder(self, source):
        self.left -= 1
        if self.left < 0 and self.puts_at_drain is None:
            self.puts_at_drain = len(self.store.puts)
        return {'lockOwner': 'export#run', **({'draining': True} if self.left < 0 else {})}


class DrainingTest(unittest.TestCase):
    """Spec 9.2: a worker call already running when the lock turns draining stops at its next owner check."""

    def test_a_running_call_writes_nothing_after_the_lock_turns_draining(self):
        docs = [gitlab_doc(f'd{i}.md') for i in range(60)]  # 3 steps of 25
        store, checkpoints = Store(), Checkpoints()
        wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab(docs)), store=store, exact=Exact())
        lock = DrainsAfter(checks=40, store=store)  # the lock turns draining during the first step
        with self.assertRaises(LockLost):
            export_one_scope({'source': 'gitlab', 'scope': 'r', 'owner': 'export#run'}, Context(), 'gitlab',
                             wiring, lock, checkpoints)
        self.assertEqual(len(store.puts), lock.puts_at_drain)  # not 1 write after the first draining check
        written = {k for k in store.objects if k.endswith('.md')}
        checkpoint = json.loads(checkpoints.body)
        self.assertLess(len(written), 60)
        # Every written but unsaved body is in flight under the claim, so the next claimant repairs it (9.1.3).
        self.assertLessEqual(written - set(checkpoint['entries']), set(checkpoint['claim']['inFlight']))

    def test_a_late_call_after_the_release_or_a_takeover_writes_nothing(self):
        for holder in ({}, {'lockOwner': 'export#newer'}):
            with self.subTest(holder=holder):
                store, checkpoints = Store(), Checkpoints()
                wiring = SimpleNamespace(adapter=GitLabAdapter(FakeGitLab([gitlab_doc('a.md')])), store=store, exact=Exact())
                lock = SimpleNamespace(holder=lambda _source, h=holder: h)
                with self.assertRaises(LockLost):
                    export_one_scope({'source': 'gitlab', 'scope': 'r', 'owner': 'export#run'}, Context(), 'gitlab',
                                     wiring, lock, checkpoints)
                self.assertEqual((store.objects, checkpoints.body), ({}, None))


if __name__ == '__main__':
    unittest.main()
