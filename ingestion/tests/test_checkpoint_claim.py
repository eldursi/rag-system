"""A project_or_space claim precedes every write and preserves interrupted work."""
import json
import unittest

from common.checkpoint_store import CheckpointConflict
from common.checkpoint_claim import CheckpointOwned, claim_checkpoint
from common.engine import ImportCheckpoint, decode_checkpoint
from gitlab_import.adapter import GitLabAdapter


class MemoryStore:
    def __init__(self):
        self.value = None
        self.etag = None
        self.revision = 0

    def read(self, project_or_space):
        return self.value, self.etag

    def write(self, project_or_space, body, etag):
        if etag != self.etag:
            raise CheckpointConflict(project_or_space)
        self.revision += 1
        self.etag = str(self.revision)
        self.value = body
        return self.etag


class ScopeClaimTest(unittest.TestCase):
    def test_new_claim_starts_from_a_valid_empty_checkpoint(self):
        store = MemoryStore()
        claim = claim_checkpoint(store, 'p', 'first', 'later')
        self.assertEqual(decode_checkpoint(GitLabAdapter(None), json.dumps(claim.state).encode()), ImportCheckpoint())

    def test_live_claim_blocks_other_writer_and_preserves_checkpoint(self):
        store = MemoryStore()
        store.write('p', b'{"entries":{"a":1}}', None)
        first = claim_checkpoint(store, 'p', 'first', '2026-12-03T00:00:00Z')
        first.before_write(['a'])
        saved = store.value
        with self.assertRaises(CheckpointOwned):
            claim_checkpoint(store, 'p', 'second', '2026-12-03T01:00:00Z')
        self.assertEqual(store.value, saved)
        self.assertEqual(json.loads(saved)['entries'], {'a': 1})

    def test_expiry_alone_does_not_allow_recovery(self):
        store = MemoryStore()
        claim_checkpoint(store, 'p', 'first', '2000-01-01T00:00:00Z').before_write(['a'])
        with self.assertRaises(CheckpointOwned):
            claim_checkpoint(store, 'p', 'second', '2026-12-03T00:00:00Z')

    def test_proven_stopped_writer_is_repaired_before_new_work(self):
        store = MemoryStore()
        claim_checkpoint(store, 'p', 'first', '2000-01-01T00:00:00Z').before_write(['a'])
        second = claim_checkpoint(store, 'p', 'second', '2026-12-03T00:00:00Z',
                             stopped=lambda invocation: invocation == 'first')
        with self.assertRaises(CheckpointOwned):
            second.before_write(['b'])
        repaired = []
        second.repair(repaired.append)
        self.assertEqual(repaired, ['a'])
        second.before_write(['b'])
        second.checkpoint({'entries': {'b': 2}})
        second.finish({'entries': {'b': 2}})
        self.assertEqual(json.loads(store.value), {'entries': {'b': 2}})

    def test_conflict_stops_a_writer_from_advancing(self):
        store = MemoryStore()
        first = claim_checkpoint(store, 'p', 'first', '2026-12-03T00:00:00Z')
        store.write('p', b'{"entries": {}}', store.etag)
        with self.assertRaises(CheckpointConflict):
            first.before_write(['a'])
        with self.assertRaises(CheckpointConflict):
            first.finish({'entries': {'a': 1}})

    def test_interleaved_claims_have_only_one_winner(self):
        class RacingStore(MemoryStore):
            def read(self, project_or_space):
                body, etag = super().read(project_or_space)
                if etag is None:
                    self.write(project_or_space, b'{"claim":{"invocation":"winner","expiresAt":"later","inFlight":[]}}', None)
                return body, etag
        store = RacingStore()
        with self.assertRaises(CheckpointConflict):
            claim_checkpoint(store, 'p', 'loser', 'later')
        self.assertEqual(json.loads(store.value)['claim']['invocation'], 'winner')

    def test_failed_repair_keeps_claim_and_inflight_keys(self):
        store = MemoryStore()
        claim_checkpoint(store, 'p', 'first', 'old').before_write(['a', 'b'])
        second = claim_checkpoint(store, 'p', 'second', 'later', stopped=lambda _: True)
        def failed_repair(key):
            raise RuntimeError(key)
        with self.assertRaises(RuntimeError):
            second.repair(failed_repair)
        with self.assertRaises(CheckpointOwned):
            second.finish({'entries': {}})
        self.assertEqual(json.loads(store.value)['claim']['inFlight'], ['a', 'b'])

    def test_finish_cannot_clear_uncheckpointed_inflight_work(self):
        store = MemoryStore()
        claim = claim_checkpoint(store, 'p', 'first', 'later')
        claim.before_write(['a'])
        with self.assertRaises(CheckpointOwned):
            claim.finish({'entries': {'a': 1}})
        self.assertEqual(json.loads(store.value)['claim']['inFlight'], ['a'])

    def test_repair_cannot_clear_current_invocations_inflight_work(self):
        store = MemoryStore()
        claim = claim_checkpoint(store, 'p', 'first', 'later')
        claim.before_write(['a'])
        with self.assertRaises(CheckpointOwned):
            claim.repair(lambda _: None)
        self.assertEqual(json.loads(store.value)['claim']['inFlight'], ['a'])

    def test_proven_recovery_repairs_a_torn_body_and_metadata_pair(self):
        store = MemoryStore()
        old = {'entries': {'a': {'body': 'old', 'metadata': 'old'}}}
        store.write('p', json.dumps(old).encode(), None)
        first = claim_checkpoint(store, 'p', 'first', 'old')
        first.before_write(['a'])
        objects = {'body': 'new', 'metadata': 'old'}
        second = claim_checkpoint(store, 'p', 'second', 'later', stopped=lambda _: True)
        def repair(key):
            objects.update(second.state['entries'][key])
        second.repair(repair)
        self.assertEqual(objects, second.state['entries']['a'])
        second.finish(second.state)


if __name__ == '__main__':
    unittest.main()
