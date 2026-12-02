"""Scope exports claim each write before changing corpus or exact rows."""
import json
import unittest

from common.engine import ScopeUnreadable, export_scope
from common.scope_checkpoint_store import CheckpointConflict
from common.scope_claim import claim_scope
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
        if self.etag != etag:
            raise CheckpointConflict(scope)
        self.revision += 1
        self.body, self.etag = body, str(self.revision)
        return self.etag


class GuardedStore(Store):
    def __init__(self, checkpoints, *, fail_metadata=False):
        super().__init__()
        self.checkpoints, self.fail_metadata = checkpoints, fail_metadata

    def put(self, key, body):
        claim = json.loads(self.checkpoints.body)['claim']
        document_key = key.removesuffix('.metadata.json')
        if document_key not in claim['inFlight']:
            raise AssertionError(f'write without claim: {key}')
        if self.fail_metadata and key.endswith('.metadata.json'):
            raise RuntimeError('interrupted after body')
        super().put(key, body)

    def delete(self, key):
        claim = json.loads(self.checkpoints.body)['claim']
        if key.removesuffix('.metadata.json') not in claim['inFlight']:
            raise AssertionError(f'delete without claim: {key}')
        super().delete(key)


class GuardedExact(Exact):
    def __init__(self, checkpoints):
        super().__init__()
        self.checkpoints = checkpoints

    def put_identifier(self, identifier, document_key, origin):
        if document_key not in json.loads(self.checkpoints.body)['claim']['inFlight']:
            raise AssertionError('exact put without claim')
        super().put_identifier(identifier, document_key, origin)

    def delete_identifier(self, identifier, document_key):
        if document_key not in json.loads(self.checkpoints.body)['claim']['inFlight']:
            raise AssertionError('exact delete without claim')
        super().delete_identifier(identifier, document_key)


class ScopeExportTest(unittest.TestCase):
    def test_unreadable_scope_is_stale_and_keeps_its_checkpoint(self):
        class Unreadable(GitLabAdapter):
            def list_scope_resumable(self, state, scope, listing, should_stop):
                raise ScopeUnreadable('source unavailable')
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints)
        result = export_scope(Unreadable(FakeGitLab([gitlab_doc('a.md')])), store,
                              GuardedExact(checkpoints), 'r', claim, lambda: None).result
        self.assertTrue(result.export_complete)  # D-74: stale keeps everything; ExportSource fails an all-stale source
        self.assertEqual(result.stale, 1)
        self.assertEqual(store.objects, {})

    def test_claim_precedes_body_and_metadata_and_checkpoint_releases_it(self):
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'r', 'run', 'later')
        store, exact = GuardedStore(checkpoints), GuardedExact(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md', ids=(Identifier('route', '/x'),))]))
        checks = []
        result = export_scope(adapter, store, exact, 'r', claim, lambda: checks.append(True)).result
        self.assertEqual(result.written, 1)
        self.assertIn('gitlab/r/a.md', store.objects)
        self.assertIn(('route#/x', 'gitlab/r/a.md'), exact.rows)
        self.assertNotIn('claim', json.loads(checkpoints.body))
        self.assertIn('gitlab/r/a.md', json.loads(checkpoints.body)['entries'])
        self.assertGreaterEqual(len(checks), 2)

    def test_failed_metadata_write_keeps_inflight_for_repair(self):
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints, fail_metadata=True)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            export_scope(adapter, store, Exact(), 'r', claim, lambda: None)
        self.assertEqual(json.loads(checkpoints.body)['claim']['inFlight'], ['gitlab/r/a.md'])
        self.assertIn('gitlab/r/a.md', store.objects)

    def test_stale_claim_cannot_write_any_object(self):
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'r', 'run', 'later')
        checkpoints.write('r', checkpoints.body, checkpoints.etag)
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaises(CheckpointConflict):
            export_scope(adapter, store, GuardedExact(checkpoints), 'r', claim, lambda: None)
        self.assertEqual(store.objects, {})

    def test_another_scopes_claim_cannot_authorize_this_export(self):
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'other', 'run', 'later')
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaises(ValueError):
            export_scope(adapter, store, GuardedExact(checkpoints), 'r', claim, lambda: None)
        self.assertEqual(store.objects, {})

    def test_loss_of_source_ownership_stops_later_writes_and_keeps_inflight(self):
        checkpoints = Checkpoints()
        claim = claim_scope(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        checks = []
        def assert_owner():
            checks.append(True)
            if len(checks) == 4:
                raise RuntimeError('lock lost')
        with self.assertRaisesRegex(RuntimeError, 'lock lost'):
            export_scope(adapter, store, GuardedExact(checkpoints), 'r', claim, assert_owner)
        self.assertIn('gitlab/r/a.md', store.objects)
        self.assertNotIn('gitlab/r/a.md.metadata.json', store.objects)
        self.assertEqual(json.loads(checkpoints.body)['claim']['inFlight'], ['gitlab/r/a.md'])

    def test_removed_document_deletes_only_its_claimed_objects_and_exact_row(self):
        checkpoints = Checkpoints()
        store, exact = GuardedStore(checkpoints), GuardedExact(checkpoints)
        ident = Identifier('route', '/shared')
        documents = [gitlab_doc('a.md', ids=(ident,)), gitlab_doc('b.md', ids=(ident,))]
        first = claim_scope(checkpoints, 'r', 'first', 'later')
        export_scope(GitLabAdapter(FakeGitLab(documents)), store, exact, 'r', first, lambda: None)
        second = claim_scope(checkpoints, 'r', 'second', 'later')
        export_scope(GitLabAdapter(FakeGitLab(documents[1:])), store, exact, 'r', second, lambda: None)
        self.assertNotIn('gitlab/r/a.md', store.objects)
        self.assertNotIn((ident.key, 'gitlab/r/a.md'), exact.rows)
        self.assertIn((ident.key, 'gitlab/r/b.md'), exact.rows)


if __name__ == '__main__':
    unittest.main()
