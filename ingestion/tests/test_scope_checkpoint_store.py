"""Conditional scope checkpoints prevent competing workers from losing state."""
import io
import unittest

from common.scope_checkpoint_store import CheckpointConflict, ScopeCheckpointStore


class PreconditionFailed(Exception):
    response = {"Error": {"Code": "PreconditionFailed"}}


class MemoryS3:
    class exceptions:
        class NoSuchKey(Exception):
            pass

    def __init__(self):
        self.objects = {}
        self.revision = 0

    def get_object(self, *, Bucket, Key):
        if Key not in self.objects:
            raise self.exceptions.NoSuchKey()
        body, etag = self.objects[Key]
        return {"Body": io.BytesIO(body), "ETag": etag}

    def put_object(self, *, Bucket, Key, Body, **condition):
        previous = self.objects.get(Key)
        if (condition.get("IfNoneMatch") == "*" and previous is not None or
                "IfMatch" in condition and (previous is None or previous[1] != condition["IfMatch"])):
            raise PreconditionFailed()
        self.revision += 1
        etag = f'"{self.revision}"'
        self.objects[Key] = (Body, etag)
        return {"ETag": etag}

    def get_paginator(self, name):
        assert name == "list_objects_v2"
        return self

    def paginate(self, *, Bucket, Prefix):
        yield {"Contents": [{"Key": key} for key in self.objects if key.startswith(Prefix)]}

    def delete_object(self, *, Bucket, Key, IfMatch):
        if Key not in self.objects or self.objects[Key][1] != IfMatch:
            raise PreconditionFailed()
        del self.objects[Key]


class ScopeCheckpointStoreTest(unittest.TestCase):
    def test_stale_writer_cannot_replace_the_newer_checkpoint(self):
        store = ScopeCheckpointStore(MemoryS3(), "corpus", "gitlab")
        self.assertEqual(store.read("group/project"), (None, None))
        first = store.write("group/project", b"first", None)
        store.write("group/project", b"newer", first)
        with self.assertRaises(CheckpointConflict):
            store.write("group/project", b"stale", first)
        self.assertEqual(store.read("group/project")[0], b"newer")

    def test_scope_paths_are_encoded_and_distinct(self):
        client = MemoryS3()
        store = ScopeCheckpointStore(client, "corpus", "gitlab")
        store.write("a/b", b"one", None)
        store.write("a/b-2", b"two", None)
        self.assertEqual(set(client.objects), {
            "ingestion-state/gitlab/scopes/a%2Fb.json",
            "ingestion-state/gitlab/scopes/a%2Fb-2.json",
        })

    def test_two_creators_cannot_both_claim_a_new_scope(self):
        store = ScopeCheckpointStore(MemoryS3(), "corpus", "gitlab")
        store.write("group/project", b"first", None)
        with self.assertRaises(CheckpointConflict):
            store.write("group/project", b"second", None)
        self.assertEqual(store.read("group/project")[0], b"first")

    def test_cleanup_lists_scopes_and_cannot_delete_a_changed_checkpoint(self):
        store = ScopeCheckpointStore(MemoryS3(), "corpus", "gitlab")
        first = store.write("a/b", b"one", None)
        current = store.write("a/b", b"two", first)
        store.write("c", b"other", None)
        self.assertEqual(set(store.list_scopes()), {"a/b", "c"})
        with self.assertRaises(CheckpointConflict):
            store.delete("a/b", first)
        store.delete("a/b", current)
        self.assertEqual(store.read("a/b"), (None, None))
        self.assertEqual(store.read("c")[0], b"other")
