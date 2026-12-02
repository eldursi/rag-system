"""Scope imports claim each write before changing the corpus."""
import json
import unittest

from common.engine import ListingUnavailable, import_batch
from common.checkpoint_store import CheckpointConflict
from common.checkpoint_claim import claim_checkpoint
from gitlab_import.adapter import GitLabAdapter
from gitlab_import.models import Identifier
from tests.support.sources import FakeGitLab, gitlab_doc
from tests.support.stores import Store


class Checkpoints:
    def __init__(self):
        self.body, self.etag, self.revision = None, None, 0

    def read(self, project_or_space):
        return self.body, self.etag

    def write(self, project_or_space, body, etag):
        if self.etag != etag:
            raise CheckpointConflict(project_or_space)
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




class ScopeExportTest(unittest.TestCase):
    def test_unreadable_scope_is_stale_and_keeps_its_checkpoint(self):
        class Unreadable(GitLabAdapter):
            def list_documents(self, state, project_or_space, listing, should_stop):
                raise ListingUnavailable('source unavailable')
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints)
        result = import_batch(Unreadable(FakeGitLab([gitlab_doc('a.md')])), store,
                              'r', claim, lambda: None).result
        self.assertTrue(result.import_complete)  # D-74: unreadable keeps everything; ImportSource fails an all-unreadable source
        self.assertEqual(result.unreadable, 1)
        self.assertEqual(store.objects, {})

    def test_claim_precedes_body_and_metadata_and_checkpoint_releases_it(self):
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md', ids=(Identifier('route', '/x'),))]))
        checks = []
        result = import_batch(adapter, store, 'r', claim, lambda: checks.append(True)).result
        self.assertEqual(result.written, 1)
        self.assertIn('gitlab/r/a.md', store.objects)
        self.assertNotIn('claim', json.loads(checkpoints.body))
        self.assertIn('gitlab/r/a.md', json.loads(checkpoints.body)['entries'])
        self.assertGreaterEqual(len(checks), 2)

    def test_failed_metadata_write_keeps_inflight_for_repair(self):
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints, fail_metadata=True)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            import_batch(adapter, store, 'r', claim, lambda: None)
        self.assertEqual(json.loads(checkpoints.body)['claim']['inFlight'], ['gitlab/r/a.md'])
        self.assertIn('gitlab/r/a.md', store.objects)

    def test_stale_claim_cannot_write_any_object(self):
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'r', 'run', 'later')
        checkpoints.write('r', checkpoints.body, checkpoints.etag)
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaises(CheckpointConflict):
            import_batch(adapter, store, 'r', claim, lambda: None)
        self.assertEqual(store.objects, {})

    def test_another_scopes_claim_cannot_authorize_this_export(self):
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'other', 'run', 'later')
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        with self.assertRaises(ValueError):
            import_batch(adapter, store, 'r', claim, lambda: None)
        self.assertEqual(store.objects, {})

    def test_loss_of_source_ownership_stops_later_writes_and_keeps_inflight(self):
        checkpoints = Checkpoints()
        claim = claim_checkpoint(checkpoints, 'r', 'run', 'later')
        store = GuardedStore(checkpoints)
        adapter = GitLabAdapter(FakeGitLab([gitlab_doc('a.md')]))
        checks = []
        def assert_owner():
            checks.append(True)
            if len(checks) == 4:
                raise RuntimeError('lock lost')
        with self.assertRaisesRegex(RuntimeError, 'lock lost'):
            import_batch(adapter, store, 'r', claim, assert_owner)
        self.assertIn('gitlab/r/a.md', store.objects)
        self.assertNotIn('gitlab/r/a.md.metadata.json', store.objects)
        self.assertEqual(json.loads(checkpoints.body)['claim']['inFlight'], ['gitlab/r/a.md'])

    def test_removed_document_deletes_only_its_claimed_objects_and_exact_row(self):
        checkpoints = Checkpoints()
        store = GuardedStore(checkpoints)
        ident = Identifier('route', '/shared')
        documents = [gitlab_doc('a.md', ids=(ident,)), gitlab_doc('b.md', ids=(ident,))]
        first = claim_checkpoint(checkpoints, 'r', 'first', 'later')
        import_batch(GitLabAdapter(FakeGitLab(documents)), store, 'r', first, lambda: None)
        second = claim_checkpoint(checkpoints, 'r', 'second', 'later')
        import_batch(GitLabAdapter(FakeGitLab(documents[1:])), store, 'r', second, lambda: None)
        self.assertNotIn('gitlab/r/a.md', store.objects)


if __name__ == '__main__':
    unittest.main()
