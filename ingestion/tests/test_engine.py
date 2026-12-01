"""The shared ingestion engine driven through a minimal fake adapter.

These tests pin the adapter contract: an adapter lists changes since the stored sync state and fetches
one document; the engine owns every write, removal marker, exact-index row, completeness and the state.
"""
from __future__ import annotations

import ast
import pathlib
import sys
import types
import unittest
from unittest import mock

from common import engine
from common.engine import Identifier
from common.handler import run_export
from tests.support.runs import export_all
from tests.support.sources import FakeAdapter, TwoScopeAdapter
from tests.support.stores import Exact, Store, stored_state

SOURCE_PACKAGES = ("gitlab_export", "confluence_export")
INGESTION = pathlib.Path(__file__).resolve().parent.parent


def run(adapter, store=None, exact=None):
    store, exact = store or Store(), exact or Exact()
    return export_all(adapter, store, exact), store, exact


class TestEngine(unittest.TestCase):
    def test_writes_body_metadata_file_and_state(self):
        result, store, _e = run(FakeAdapter({"x/a.md": "A"}))
        self.assertEqual(store.objects["x/a.md"], b"A")
        self.assertIn("x/a.md.metadata.json", store.objects)
        self.assertIn(FakeAdapter.state_key, store.objects)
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

    def test_a_key_missing_from_seen_keys_is_marked_removed(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B"}))
        result, *_ = run(FakeAdapter({"x/a.md": "A"}), store, exact)
        self.assertEqual(result.marked_removed, 1)
        self.assertNotIn("x/b.md", store.objects)
        self.assertNotIn("x/b.md.metadata.json", store.objects)

    def test_an_unreadable_document_is_kept_and_the_run_is_incomplete(self):
        _r, store, exact = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B"}))
        result, *_ = run(FakeAdapter({"x/a.md": "A", "x/b.md": "B2"}, unreadable={"x/b.md"}), store, exact)
        self.assertFalse(result.export_complete)
        self.assertEqual((result.incomplete, result.marked_removed), (1, 0))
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


class TestEngineChecksEveryDocument(unittest.TestCase):
    """The engine checks the body size and the metadata file of every fetched document, whatever the source."""

    def test_a_malformed_metadata_file_is_held_back_and_the_batch_continues(self):
        for text in ('{"metadataAttributes": ', '{"metadataAttributes": null}', '{"metadataAttributes": [1]}', '[]'):
            with self.subTest(text=text):
                adapter = FakeAdapter({"x/a.md": "A", "x/b.md": "B"}, metadata={"x/b.md": text})
                result, store, _e = run(adapter)
                self.assertEqual((result.written, result.held_back), (1, 1))
                self.assertEqual(store.objects["x/a.md"], b"A")
                self.assertNotIn("x/b.md", store.objects)
                self.assertEqual(stored_state(store, FakeAdapter).held_back["x/b.md"].reason, "metadata-malformed")

    def test_a_body_over_1_mb_from_any_adapter_is_held_back(self):
        big = "x" * (engine.MAX_DOCUMENT_BYTES + 1)
        result, store, _e = run(FakeAdapter({"x/a.md": "A", "x/big.md": big}))
        self.assertEqual((result.written, result.held_back), (1, 1))
        self.assertNotIn("x/big.md", store.objects)
        self.assertEqual(stored_state(store, FakeAdapter).held_back["x/big.md"].reason, "over 1 MB")

    def test_a_body_of_exactly_1_mb_is_written(self):
        result, *_ = run(FakeAdapter({"x/a.md": "x" * engine.MAX_DOCUMENT_BYTES}))
        self.assertEqual((result.written, result.held_back), (1, 0))


class TestUnreadableScope(unittest.TestCase):
    """The engine, not the adapter, keeps a scope whose listing raised ``ScopeUnreadable``."""

    def setUp(self):
        self.store, self.exact = Store(), Exact()
        export_all(TwoScopeAdapter({"x/a.md": "A", "y/b.md": "B"}), self.store, self.exact)

    def test_an_unreadable_scope_keeps_its_keys_and_cursor_and_is_stale(self):
        adapter = TwoScopeAdapter({"x/a.md": "A2"}, version="2", unreadable_scopes={"y"})
        result = export_all(adapter, self.store, self.exact, last_sync="2026-11-30T03:00:00Z")
        state = stored_state(self.store, adapter)
        self.assertEqual(self.store.objects["y/b.md"], b"B")  # not marked removed
        self.assertEqual(result.marked_removed, 0)
        self.assertEqual(state.cursors["y/"], {"v": "1"})  # the prior cursor
        self.assertEqual(state.stale["y"].reason, "y answered 503")
        self.assertEqual(result.stale, 1)
        # The other scope syncs normally.
        self.assertEqual(self.store.objects["x/a.md"], b"A2")
        self.assertEqual(state.cursors["x/"], {"v": "2"})
        self.assertNotIn("x", state.stale)

    def test_every_scope_unreadable_is_source_unavailable_and_changes_nothing(self):
        self.store.puts.clear()
        adapter = TwoScopeAdapter({}, version="2", unreadable_scopes={"x", "y"})
        with self.assertRaises(engine.SourceUnavailable):
            export_all(adapter, self.store, self.exact)
        self.assertEqual((self.store.puts, self.store.deletes), ([], []))


class TestSharedHandler(unittest.TestCase):
    """``common.handler.run_export`` runs only the sync protocol actions."""

    def test_an_event_without_an_action_is_refused_and_exports_nothing(self):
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
        # Root AGENTS.md rule 1; the shared handler is the one reader of AWS_REGION.
        self.assertEqual(self._session_region({}), "eu-west-1")

    def test_region_is_overridable(self):
        self.assertEqual(self._session_region({"AWS_REGION": "eu-central-1"}), "eu-central-1")


class TestContentType(unittest.TestCase):
    def test_every_written_extension_has_its_content_type(self):
        self.assertEqual(engine.content_type_for("gitlab/r/a.md"), "text/markdown; charset=utf-8")
        self.assertEqual(engine.content_type_for("confluence/ENG/1.html"), "text/html; charset=utf-8")
        self.assertEqual(engine.content_type_for("confluence/ENG/1.html.metadata.json"), "application/json")

    def test_an_unknown_extension_raises(self):
        with self.assertRaises(ValueError):
            engine.content_type_for("x/a.png")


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


class TestTestIsolation(unittest.TestCase):
    def test_no_test_module_imports_another_test_module(self):
        offenders = {
            path.name: node.module
            for path in (INGESTION / "tests").glob("test_*.py")
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("tests.test_")
        }
        self.assertEqual(offenders, {})
