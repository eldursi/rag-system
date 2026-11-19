"""Confluence through ``engine.run_sync`` with in-memory fakes, zero AWS/network calls.
Pins AGENTS.md rule 7 for Confluence: I1 (unchanged pages never rewritten) and F1 Tombstones for
removed pages (D-50), plus fail-closed listing, the stored HTML document (D-126) and the KB trigger
on every run."""
from __future__ import annotations

import unittest

from common import engine
from confluence_export import content
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.models import ConfluencePage, PageSummary, SpaceUnreadable


def run_sync(*, source, store, kb):
    """One engine run with the Confluence adapter; Confluence has no exact index."""
    return engine.run_sync(ConfluenceAdapter(source), store, None, kb)


def page(page_id="1", title="Runbook", body="<p>Restart the pod.</p>", version=1, space="ENG"):
    return ConfluencePage(
        space=space,
        page_id=page_id,
        title=title,
        version=version,
        url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{page_id}",
        body_html=body,
    )


class FakeSource:
    """One space (ENG). ``pages`` are its current pages; the listing reports them without bodies
    and ``read_page`` returns the full page (REST v2, D-77)."""

    spaces = ("ENG",)

    def __init__(self, pages=None, fail_listing=False):
        self.pages = pages or []
        self.fail_listing = fail_listing

    def space_id(self, space):
        return "1"

    def list_space(self, space, space_id):
        if self.fail_listing:
            raise SpaceUnreadable("Confluence API 500")
        return [PageSummary(p.space, p.page_id, p.version, p.parent_id, p.title) for p in self.pages]

    def read_page(self, summary):
        return next(p for p in self.pages if p.page_id == summary.page_id)

class FakeStore:
    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.put_calls: list[str] = []
        self.delete_calls: list[str] = []

    def get(self, key):
        return self.objects.get(key)

    def put(self, key, body):
        self.objects[key] = body
        self.put_calls.append(key)

    def delete(self, key):
        self.objects.pop(key, None)
        self.delete_calls.append(key)


class FakeKb:
    def __init__(self):
        self.calls = 0

    def start_ingest(self):
        self.calls += 1
        return True


class TestConfluenceSync(unittest.TestCase):
    def test_first_run_writes_page_and_sidecar(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        result = run_sync(source=source, store=store, kb=kb)
        self.assertEqual(result.written, 1)
        self.assertEqual(result.sidecars_written, 1)
        self.assertIn("confluence/ENG/1.html", store.objects)
        self.assertIn("confluence/ENG/1.html.metadata.json", store.objects)
        self.assertTrue(result.ingest_triggered)
        self.assertEqual(kb.calls, 1)

    def test_second_identical_run_writes_nothing_but_still_triggers_ingest(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        store.put_calls.clear()
        result = run_sync(source=source, store=store, kb=kb)
        self.assertEqual(result.written, 0)
        self.assertEqual(result.unchanged, 0)  # not even fetched: the version is unchanged (D-77)
        self.assertEqual(store.put_calls, [])  # I1: no rewrite, not even the manifest
        self.assertEqual(kb.calls, 2)  # the trigger is called every run

    def test_changed_page_body_rewrites_only_that_page(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        source.pages = [page(body="<p>Restart the pod TWICE.</p>", version=2)]
        result = run_sync(source=source, store=store, kb=kb)
        self.assertEqual(result.written, 1)
        self.assertIn(b"TWICE", store.objects["confluence/ENG/1.html"])

    def test_removed_page_tombstones_page_and_sidecar(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        source.pages = []
        result = run_sync(source=source, store=store, kb=kb)
        self.assertEqual(result.tombstoned, 1)  # the page (+ its sidecar)
        self.assertNotIn("confluence/ENG/1.html", store.objects)
        self.assertNotIn("confluence/ENG/1.html.metadata.json", store.objects)

    def test_listing_failure_aborts_before_tombstoning(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        source.fail_listing = True
        with self.assertRaises(RuntimeError):
            run_sync(source=source, store=store, kb=kb)
        self.assertIn("confluence/ENG/1.html", store.objects)  # nothing deleted (fail closed)
        self.assertEqual(store.delete_calls, [])

    def test_page_text_is_the_rendered_body_under_an_escaped_title_heading(self):
        # D-126: the export_view body is stored as-is; the title heading is added (the body has none).
        text = content.page_text(page(title="Deploy <prod> & roll back", body="<table><tr><td>a</td></tr></table>"))
        self.assertEqual(
            text,
            "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>Deploy &lt;prod&gt; &amp; roll back</title></head>\n"
            "<body>\n<h1>Deploy &lt;prod&gt; &amp; roll back</h1>\n<table><tr><td>a</td></tr></table>\n</body></html>\n",
        )

    def test_a_body_that_already_starts_with_the_title_heading_gets_no_second_one(self):
        text = content.page_text(page(body="<h1>Runbook</h1><p>Restart the pod.</p>"))
        self.assertEqual(text.count("<h1>"), 1)
        self.assertIn("<body>\n<h1>Runbook</h1><p>Restart the pod.</p>\n</body>", text)

    def test_an_old_markdown_key_is_tombstoned_when_the_page_is_written_as_html(self):
        # Keys written before D-126 end in .md; the first run after the switch replaces each one.
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        old = "confluence/ENG/1.md"
        prior = engine.SyncState(entries={old: engine.StateEntry(key=old, body_sha="x", sidecar_sha="y", version="1",
                                                                  label="Runbook")})
        store.objects[old] = b"# Runbook"
        store.objects[old + ".metadata.json"] = b"{}"
        store.objects[content.MANIFEST_KEY] = ConfluenceAdapter(None).encode_state(prior)
        result = run_sync(source=source, store=store, kb=kb)
        self.assertEqual((result.written, result.tombstoned), (1, 1))
        self.assertNotIn(old, store.objects)
        self.assertNotIn(old + ".metadata.json", store.objects)
        self.assertIn("confluence/ENG/1.html", store.objects)

    def test_corrupt_manifest_aborts_run_and_deletes_nothing(self):
        # Fail closed (D-50): a corrupt manifest treated as empty would forget every
        # tracked object - removed pages would linger and keep being cited. Must fail closed.
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        store.objects[content.MANIFEST_KEY] = b"{not json"
        with self.assertRaises(RuntimeError):
            run_sync(source=source, store=store, kb=kb)
        self.assertEqual(store.delete_calls, [])

    def test_wrong_shaped_manifest_aborts_run(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        store.objects[content.MANIFEST_KEY] = b'{"pages": "not-a-dict"}'
        with self.assertRaises(RuntimeError):
            run_sync(source=source, store=store, kb=kb)

    def test_page_text_is_deterministic(self):
        # I1: identical input gives identical bytes, so the SHA gate skips the rewrite.
        body = "<h2>Steps</h2><ul><li>one</li><li>two</li></ul>"
        self.assertEqual(content.page_text(page(body=body)), content.page_text(page(body=body)))


if __name__ == "__main__":
    unittest.main()


class TestSidecarRefreshOnMetadataChange(unittest.TestCase):
    """A page LABELLED deprecated with no body edit must still rewrite the sidecar."""

    def _page(self, deprecated, version=1):
        return ConfluencePage(
            space="ENG", page_id="1", title="Runbook", version=version,
            url="https://x/wiki/1", body_html="<p>Restart the pod.</p>",
            updated_at="2024-01-01T00:00:00Z", deprecated=deprecated,
        )

    def test_deprecation_by_label_refreshes_sidecar_without_rewriting_body(self):
        store, kb = FakeStore(), FakeKb()
        run_sync(source=FakeSource(pages=[self._page(False)]), store=store, kb=kb)
        store.put_calls.clear()
        # Same body, now deprecated (label added, no body edit). Since D-77 a page is fetched only
        # when its version, parent or title changes, so the label is read with the next version.
        result = run_sync(source=FakeSource(pages=[self._page(True, version=2)]), store=store, kb=kb)
        body_key = "confluence/ENG/1.html"
        sidecar_key = body_key + ".metadata.json"
        self.assertNotIn(body_key, store.put_calls)  # body unchanged → not rewritten (no re-embed)
        self.assertIn(sidecar_key, store.put_calls)  # sidecar refreshed
        self.assertIn(b'"booleanValue":true', store.objects[sidecar_key])
        self.assertEqual(result.written, 0)
        self.assertEqual(result.sidecars_written, 1)


class TestPageFreshnessSidecar(unittest.TestCase):
    """The page sidecar carries deprecated (always) + modified_at (from the version's createdAt)."""

    def test_sidecar_always_carries_deprecated_false(self):
        sidecar = content.build_page_sidecar(page())
        self.assertIn('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}', sidecar)

    def test_deprecated_page_flows_into_sidecar(self):
        p = ConfluencePage(
            space="ENG", page_id="1", title="Old", version=2,
            url="https://x/wiki/1", body_html="<p>x</p>", updated_at="", deprecated=True,
        )
        self.assertIn('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}', content.build_page_sidecar(p))

    def test_version_when_becomes_numeric_modified_at(self):
        p = ConfluencePage(
            space="ENG", page_id="1", title="P", version=3,
            url="https://x/wiki/1", body_html="<p>x</p>", updated_at="2024-06-01T00:00:00.000Z",
        )
        self.assertIn('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}', content.build_page_sidecar(p))
