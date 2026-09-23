"""Unit tests for the Confluence export sync - in-memory fakes, zero AWS/network calls.
Covers: I1 idempotency (unchanged pages never rewritten), attachment capture with media-type
allowlist, F1 tombstones for removed pages/attachments, fail-closed listing, image markers in
extracted text, and the unconditional KB trigger."""
from __future__ import annotations

import unittest

from confluence_export import content
from confluence_export.models import ConfluenceAttachment, ConfluencePage
from confluence_export.sync import run_sync


def page(page_id="1", title="Runbook", body="<p>Restart the pod.</p>", version=1, space="ENG"):
    return ConfluencePage(
        space=space,
        page_id=page_id,
        title=title,
        version=version,
        url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{page_id}",
        body_html=body,
    )


def attachment(page_id="1", att_id="a1", filename="diagram.png", media_type="image/png", version=1):
    return ConfluenceAttachment(
        space="ENG",
        page_id=page_id,
        attachment_id=att_id,
        filename=filename,
        media_type=media_type,
        version=version,
        download_path=f"/download/attachments/{page_id}/{filename}",
    )


class FakeSource:
    def __init__(self, pages=None, attachments=None, fail_listing=False):
        self.pages = pages or []
        self.attachments = attachments or {}
        self.fail_listing = fail_listing
        self.downloads = []
        self.attachment_list_calls = []

    def list_pages(self):
        if self.fail_listing:
            raise RuntimeError("Confluence API 500")
        return self.pages

    def list_attachments(self, p):
        self.attachment_list_calls.append(p.page_id)
        return self.attachments.get(p.page_id, [])

    def download_attachment(self, att):
        self.downloads.append(att.attachment_id)
        return b"\x89PNG fake bytes"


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


class TestConfluenceSync(unittest.TestCase):
    def test_first_run_writes_page_sidecar_and_attachment(self):
        source = FakeSource(pages=[page()], attachments={"1": [attachment()]})
        store, kb = FakeStore(), FakeKb()
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.written, 1)
        self.assertEqual(result.sidecars_written, 1)
        self.assertEqual(result.attachments_written, 1)
        self.assertIn("confluence/ENG/1.md", store.objects)
        self.assertIn("confluence/ENG/1.md.metadata.json", store.objects)
        self.assertIn("confluence-attachments/ENG/1/a1-diagram.png", store.objects)
        self.assertTrue(result.ingest_triggered)
        self.assertEqual(kb.calls, 1)

    def test_second_identical_run_writes_nothing_but_still_triggers_ingest(self):
        source = FakeSource(pages=[page()], attachments={"1": [attachment()]})
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        store.put_calls.clear()
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.written, 0)
        self.assertEqual(result.attachments_written, 0)
        self.assertEqual(result.unchanged, 1)
        self.assertEqual(store.put_calls, [])  # I1: no rewrite, not even the manifest
        self.assertEqual(kb.calls, 2)  # trigger stays unconditional

    def test_changed_page_body_rewrites_only_that_page(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        source.pages = [page(body="<p>Restart the pod TWICE.</p>", version=2)]
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.written, 1)
        self.assertIn(b"TWICE", store.objects["confluence/ENG/1.md"])

    def test_attachment_version_bump_redownloads(self):
        source = FakeSource(pages=[page()], attachments={"1": [attachment(version=1)]})
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        source.attachments = {"1": [attachment(version=2)]}
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.attachments_written, 1)
        self.assertEqual(source.downloads, ["a1", "a1"])

    def test_non_captured_media_type_is_skipped(self):
        source = FakeSource(pages=[page()], attachments={"1": [attachment(filename="x.zip", media_type="application/zip")]})
        store, kb = FakeStore(), FakeKb()
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.attachments_written, 0)
        self.assertEqual(result.skipped_attachments, ["x.zip"])

    def test_text_only_capture_off_never_lists_downloads_or_writes_attachments(self):
        # P3-text / E10: disabling BDA is insufficient. The source attachment endpoint and binary
        # download must be unreachable from a text-only run, even for capturable image/PDF types.
        source = FakeSource(pages=[page()], attachments={"1": [attachment()]})
        store, kb = FakeStore(), FakeKb()

        result = run_sync(source=source, store=store, kb=kb, capture_attachments=False)

        self.assertEqual(source.attachment_list_calls, [])
        self.assertEqual(source.downloads, [])
        self.assertEqual(result.attachments_written, 0)
        self.assertFalse(any(key.startswith("confluence-attachments/") for key in store.objects))
        self.assertIn("confluence/ENG/1.md", store.objects)  # page text still indexes normally

    def test_text_only_mode_preserves_prior_attachment_deletion_ownership(self):
        # A text-only run must not infer that existing binary evidence was deleted. Keep that
        # manifest ownership intact for the later attachment-cleanup state machine.
        source = FakeSource(pages=[page()], attachments={"1": [attachment()]})
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb, capture_attachments=True)

        source.pages, source.attachments = [], {}
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=False)

        attachment_key = "confluence-attachments/ENG/1/a1-diagram.png"
        self.assertEqual(source.attachment_list_calls, ["1"])
        self.assertEqual(result.tombstoned, 1)  # only the removed page; attachment is preserved
        self.assertIn(attachment_key, store.objects)
        self.assertIn(b'"attachments"', store.objects[content.MANIFEST_KEY])
        self.assertIn(b"a1-diagram.png", store.objects[content.MANIFEST_KEY])

    def test_removed_page_tombstones_page_and_its_attachments(self):
        source = FakeSource(pages=[page()], attachments={"1": [attachment()]})
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        source.pages, source.attachments = [], {}
        result = run_sync(source=source, store=store, kb=kb, capture_attachments=True)
        self.assertEqual(result.tombstoned, 2)  # the page (+sidecar) and the attachment (+sidecar)
        self.assertNotIn("confluence/ENG/1.md", store.objects)
        self.assertNotIn("confluence/ENG/1.md.metadata.json", store.objects)
        self.assertNotIn("confluence-attachments/ENG/1/a1-diagram.png", store.objects)

    def test_listing_failure_aborts_before_tombstoning(self):
        source = FakeSource(pages=[page()])
        store, kb = FakeStore(), FakeKb()
        run_sync(source=source, store=store, kb=kb)
        source.fail_listing = True
        with self.assertRaises(RuntimeError):
            run_sync(source=source, store=store, kb=kb)
        self.assertIn("confluence/ENG/1.md", store.objects)  # nothing deleted (fail closed)
        self.assertEqual(store.delete_calls, [])

    def test_image_markers_appear_in_extracted_text(self):
        body = '<p>Architecture:</p><ac:image><ri:attachment ri:filename="arch.png"/></ac:image>'
        text = content.page_text(page(body=body))
        self.assertIn("[image: arch.png]", text)
        self.assertIn("# Runbook", text)

    def test_corrupt_manifest_aborts_run_and_deletes_nothing(self):
        # Codex 019f609c Medium #3: a corrupt manifest treated as empty would forget every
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
        store.objects[content.MANIFEST_KEY] = b'{"pages": "not-a-dict", "attachments": {}}'
        with self.assertRaises(RuntimeError):
            run_sync(source=source, store=store, kb=kb)

    def test_extraction_is_deterministic(self):
        body = "<h2>Steps</h2><ul><li>one</li><li>two</li></ul><script>evil()</script>"
        a = content.page_text(page(body=body))
        b = content.page_text(page(body=body))
        self.assertEqual(a, b)
        self.assertIn("- one", a)
        self.assertNotIn("evil", a)


if __name__ == "__main__":
    unittest.main()


class TestSidecarRefreshOnMetadataChange(unittest.TestCase):
    """Codex High: a page LABELLED deprecated with no body edit must still rewrite the sidecar."""

    def _page(self, deprecated):
        return ConfluencePage(
            space="ENG", page_id="1", title="Runbook", version=1,
            url="https://x/wiki/1", body_html="<p>Restart the pod.</p>",
            updated_at="2024-01-01T00:00:00Z", deprecated=deprecated,
        )

    def test_deprecation_by_label_refreshes_sidecar_without_rewriting_body(self):
        store, kb = FakeStore(), FakeKb()
        run_sync(source=FakeSource(pages=[self._page(False)]), store=store, kb=kb)
        store.put_calls.clear()
        # Same body, now deprecated (label added, no body edit).
        result = run_sync(source=FakeSource(pages=[self._page(True)]), store=store, kb=kb)
        body_key = "confluence/ENG/1.md"
        sidecar_key = body_key + ".metadata.json"
        self.assertNotIn(body_key, store.put_calls)  # body unchanged → not rewritten (no re-embed)
        self.assertIn(sidecar_key, store.put_calls)  # sidecar refreshed
        self.assertIn(b'"booleanValue":true', store.objects[sidecar_key])
        self.assertEqual(result.written, 0)
        self.assertEqual(result.sidecars_written, 1)


class TestPageFreshnessSidecar(unittest.TestCase):
    """Slice 5: the page sidecar carries deprecated (always) + modified_at (from version.when)."""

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

    def test_attachment_provenance_inherits_page_deprecation(self):
        sidecar = content.build_attachment_sidecar(attachment(), "https://x/wiki/1", deprecated=True)
        self.assertIn('"deprecated":true', sidecar)  # compact separators (provenance payload)
