"""The shared ingestion engine (ticket 27, D-50) driven through a minimal fake adapter.

These tests pin the adapter seam that later tickets extend (06 error policy, 07 per-project
isolation, 18 change-only sync): an adapter lists changes since the stored sync state and fetches
one document; the engine owns every write, Tombstone, exact-index row, completeness and the state.
"""
from __future__ import annotations

import ast
import json
import pathlib
import unittest

from common import engine
from common.engine import Changes, Document, Identifier, StateEntry, SyncState
from tests.fakes import export_all

STATE_KEY = "ingestion-state/fake.json"


class FakeAdapter:
    """Lists ``docs`` (key -> body) and fetches them; ``unreadable`` keys fetch as None."""

    name = "fake"
    state_key = STATE_KEY
    scopes = ("x",)

    def __init__(self, docs: dict[str, str], unreadable=(), fail_listing=False, ids=None):
        self.docs = docs
        self.unreadable = set(unreadable)
        self.fail_listing = fail_listing
        self.ids = ids or {}
        self.fetched: list[str] = []
        self.seen_state: SyncState | None = None

    def decode_state(self, raw: bytes | None) -> SyncState:
        if raw is None:
            return SyncState()
        entries = {
            k: StateEntry(key=k, body_sha=v["b"], metadata_sha=v["s"],
                          identifiers=tuple(Identifier(*i) for i in v["i"]))
            for k, v in json.loads(raw).items()
        }
        return SyncState(entries=entries)

    def encode_state(self, state: SyncState) -> bytes:
        return json.dumps({
            k: {"b": e.body_sha, "s": e.metadata_sha, "i": [[i.kind, i.value] for i in e.identifiers]}
            for k, e in state.entries.items()
        }).encode()

    def scope_prefix(self, scope: str) -> str:
        return scope + "/"

    def list_changes(self, state: SyncState, scopes=None) -> Changes:
        self.seen_state = state
        if self.fail_listing:
            raise RuntimeError("listing failed")
        return Changes(refs={key: key for key in self.docs}, seen_keys=frozenset(self.docs))

    def fetch(self, ref: str) -> Document | None:
        self.fetched.append(ref)
        if ref in self.unreadable:
            return None
        return Document(
            key=ref, body=self.docs[ref], metadata_json='{"t":"%s"}' % ref,
            identifiers=self.ids.get(ref, ()), origin=ref,
        )


class Store:
    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.puts: list[str] = []
        self.deletes: list[str] = []

    def get(self, key):
        return self.objects.get(key)

    def put(self, key, body):
        self.objects[key] = body
        self.puts.append(key)

    def delete(self, key):
        self.objects.pop(key, None)
        self.deletes.append(key)


class Exact:
    def __init__(self):
        self.rows: dict[str, object] = {}

    def put_identifier(self, identifier, origin):
        self.rows[identifier.key] = origin

    def delete_identifier(self, identifier):
        self.rows.pop(identifier.key, None)


def run(adapter, store=None, exact=None):
    store, exact = store or Store(), exact or Exact()
    return export_all(adapter, store, exact), store, exact


class TestEngine(unittest.TestCase):
    def test_writes_body_metadata_file_and_state(self):
        result, store, _e = run(FakeAdapter({"x/a.md": "A"}))
        self.assertEqual(store.objects["x/a.md"], b"A")
        self.assertIn("x/a.md.metadata.json", store.objects)
        self.assertIn(STATE_KEY, store.objects)
        self.assertEqual(result.written, 1)
        self.assertTrue(result.export_complete)

    def test_unchanged_bytes_are_not_rewritten_and_state_is_handed_to_the_adapter(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A"}))
        store.puts.clear()
        adapter = FakeAdapter({"x/a.md": "A"})
        result, *_ = run(adapter, store, exact)
        self.assertEqual(store.puts, [])
        self.assertEqual(result.written, 0)
        self.assertIn("x/a.md", adapter.seen_state.entries)

    def test_a_key_missing_from_seen_keys_is_tombstoned(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B"}))
        result, *_ = run(FakeAdapter({"x/a.md": "A"}), store, exact)
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn("x/b.md", store.objects)
        self.assertNotIn("x/b.md.metadata.json", store.objects)

    def test_an_unreadable_document_is_kept_and_the_run_is_incomplete(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B"}))
        result, *_ = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B2"}, unreadable={"x/b.md"}), store, exact)
        self.assertFalse(result.export_complete)
        self.assertEqual((result.incomplete, result.tombstoned), (1, 0))
        self.assertEqual(store.objects["x/b.md"], b"B")

    def test_listing_failure_writes_and_deletes_nothing(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A"}))
        store.puts.clear()
        with self.assertRaises(RuntimeError):
            run(FakeAdapter({}, fail_listing=True), store, exact)
        self.assertEqual((store.puts, store.deletes), ([], []))

    def test_exact_rows_come_from_the_adapter_and_follow_the_document(self):
        ident = Identifier("route", "/x")
        _r, store, exact = run(FakeAdapter({"x/a.md": "A"}, ids={"x/a.md": (ident,)}))
        self.assertEqual(exact.rows, {"route#/x": "x/a.md"})
        run(FakeAdapter({}), store, exact)
        self.assertEqual(exact.rows, {})

    def test_identifier_work_without_an_exact_index_fails_before_any_write(self):
        store = Store()
        adapter = FakeAdapter({"x/a.md": "A"}, ids={"x/a.md": (Identifier("route", "/x"),)})
        with self.assertRaises(ValueError):
            export_all(adapter, store, None)
        self.assertEqual(store.puts, [])


class TestOneEngine(unittest.TestCase):
    def test_both_sources_return_the_engine_result_type(self):
        from confluence_export.adapter import ConfluenceAdapter
        from tests.fakes import FakeExactIndex, FakeGitLab, FakeStore, sync_gitlab

        gitlab = sync_gitlab(FakeGitLab([]), FakeStore(), FakeExactIndex())

        class NoPages:
            spaces = ("ENG",)

            def space_id(self, space):
                return "1"

            def list_space(self, space, space_id):
                return []

        confluence = export_all(ConfluenceAdapter(NoPages()), Store(), None)
        self.assertIsInstance(gitlab, engine.SyncResult)
        self.assertIsInstance(confluence, engine.SyncResult)

    def test_one_snapshot_helper(self):
        # No source package defines its own: both exporters use the engine's through run_export.
        defined = {
            node.name
            for package in SOURCE_PACKAGES
            for path in (INGESTION / package).rglob("*.py")
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.FunctionDef)
        }
        self.assertEqual(defined & {"snapshot_captured_at"}, set())


class TestSharedHandler(unittest.TestCase):
    """``common.handler.run_export`` runs only the sync protocol actions (design 69, slice 69e)."""

    def test_an_event_without_an_action_is_refused_and_exports_nothing(self):
        # Slice 69e (D-133): the old machine's whole-source export, which took the lock without
        # the "or own" clause, is gone. ExportAll and IngestAll always send an action.
        import sys
        import types
        from unittest import mock

        from common.handler import run_export

        def no_table(_name):
            raise AssertionError("no table may be read")

        def no_wiring(*_args):
            raise AssertionError("no export wiring may be built")

        session = types.SimpleNamespace(resource=no_table)
        boto3 = types.SimpleNamespace(session=types.SimpleNamespace(Session=lambda **_kw: session))
        with mock.patch.dict(sys.modules, {"boto3": boto3}), mock.patch.dict("os.environ", {"SOURCE_NAME": "fake"}, clear=True):
            for event in ({}, {"owner": "exec-1"}, None):
                with self.assertRaisesRegex(ValueError, "action"):
                    run_export(event, None, no_wiring)

    def _session_region(self, env):
        import sys
        import types
        from unittest import mock

        from common.handler import run_export

        regions = []

        def session(**kw):
            regions.append(kw.get("region_name"))
            raise RuntimeError("stop after the session")

        boto3 = types.SimpleNamespace(session=types.SimpleNamespace(Session=session))
        with mock.patch.dict(sys.modules, {"boto3": boto3}), mock.patch.dict("os.environ", env, clear=True):
            with self.assertRaises(RuntimeError):
                run_export({}, None, lambda _s: None)
        return regions[0]

    def test_region_defaults_to_eu_west_1(self):
        # AGENTS.md rule 1. Moved here from the per-source config tests (D-88): the shared handler
        # is the one reader of AWS_REGION.
        self.assertEqual(self._session_region({}), "eu-west-1")

    def test_region_is_overridable(self):
        self.assertEqual(self._session_region({"AWS_REGION": "eu-central-1"}), "eu-central-1")


class TestContentType(unittest.TestCase):
    def test_every_written_extension_has_its_content_type(self):
        self.assertEqual(engine.content_type_for("gitlab/r/a.md"), "text/markdown; charset=utf-8")
        self.assertEqual(engine.content_type_for("confluence/ENG/1.html"), "text/html; charset=utf-8")  # D-126
        self.assertEqual(engine.content_type_for("confluence/ENG/1.html.metadata.json"), "application/json")

    def test_an_unknown_extension_raises(self):
        with self.assertRaises(ValueError):
            engine.content_type_for("x/a.png")


SOURCE_PACKAGES = ("gitlab_export", "confluence_export")
INGESTION = pathlib.Path(__file__).resolve().parent.parent


def _imported_top_level_packages(package: str) -> set[str]:
    found: set[str] = set()
    for path in (INGESTION / package).rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                found.add(node.module.split(".")[0])
            elif isinstance(node, ast.Import):
                found.update(alias.name.split(".")[0] for alias in node.names)
    return found


class TestSourceIsolation(unittest.TestCase):
    def test_no_source_package_imports_another_source_package(self):
        offenders = {
            package: sorted(_imported_top_level_packages(package) & (set(SOURCE_PACKAGES) - {package}))
            for package in SOURCE_PACKAGES
        }
        self.assertEqual({p: o for p, o in offenders.items() if o}, {})

    def test_the_common_package_names_no_source(self):
        self.assertEqual(_imported_top_level_packages("common") & set(SOURCE_PACKAGES), set())


if __name__ == "__main__":
    unittest.main()
