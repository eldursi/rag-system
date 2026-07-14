"""Unit tests for attachment text extraction — in-memory fakes, zero AWS calls. Covers:
version-gated idempotency (BDA is paid — never re-extract unchanged), per-attachment fail-soft
with retry-next-run, run budget, tombstones, manifest fail-closed, and sidecar attribution."""
from __future__ import annotations

import json
import unittest

from attachment_extract import sync
from attachment_extract.sync import CapturedAttachment, run_extract


def att(att_id="a1", version="1", filename="diagram.png", page_id="p1", space="ENG"):
    return CapturedAttachment(
        key=f"confluence-attachments/{space}/{page_id}/{att_id}-{filename}",
        space=space,
        page_id=page_id,
        attachment_id=att_id,
        filename=filename,
        media_type="image/png",
        version=version,
        page_url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{page_id}",
    )


class FakeCatalog:
    def __init__(self, items=None, fail=False):
        self.items = items or []
        self.fail = fail

    def list_captured(self):
        if self.fail:
            raise RuntimeError("S3 listing failed")
        return self.items


class FakeExtractor:
    def __init__(self, fail_ids=()):
        self.calls = []
        self.fail_ids = set(fail_ids)

    def extract(self, attachment):
        self.calls.append(attachment.attachment_id)
        if attachment.attachment_id in self.fail_ids:
            raise RuntimeError("BDA job failed")
        return f"Extracted text of {attachment.filename}"


class FakeStore:
    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.delete_calls: list[str] = []

    def get(self, key):
        return self.objects.get(key)

    def put(self, key, body):
        self.objects[key] = body

    def delete(self, key):
        self.objects.pop(key, None)
        self.delete_calls.append(key)


class FakeKb:
    def __init__(self):
        self.calls = 0

    def start_ingest(self):
        self.calls += 1


class TestAttachmentExtract(unittest.TestCase):
    def test_first_run_extracts_and_writes_doc_plus_sidecar(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        result = run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.extracted, 1)
        doc = store.objects["confluence/ENG/attachments/a1.md"]
        self.assertIn(b"Extracted text of diagram.png", doc)
        self.assertIn(b"pages/p1", doc)  # attribution to the source page
        sidecar = json.loads(store.objects["confluence/ENG/attachments/a1.md.metadata.json"])
        self.assertEqual(
            sidecar["metadataAttributes"]["title"]["value"]["stringValue"], "diagram.png"
        )
        self.assertTrue(result.ingest_triggered)
        self.assertEqual(kb.calls, 1)

    def test_unchanged_version_is_never_re_extracted(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        result = run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.unchanged, 1)
        self.assertEqual(ex.calls, ["a1"])  # exactly one paid BDA call ever
        self.assertEqual(kb.calls, 2)  # trigger stays unconditional

    def test_version_bump_re_extracts(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att(version="1")]), extractor=ex, store=store, kb=kb)
        result = run_extract(catalog=FakeCatalog([att(version="2")]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.extracted, 1)
        self.assertEqual(ex.calls, ["a1", "a1"])

    def test_one_failing_attachment_does_not_block_the_rest_and_retries_next_run(self):
        store, kb = FakeStore(), FakeKb()
        ex = FakeExtractor(fail_ids={"bad"})
        items = [att(att_id="bad"), att(att_id="good", filename="ok.png")]
        result = run_extract(catalog=FakeCatalog(items), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.extracted, 1)
        self.assertEqual(len(result.failed), 1)
        self.assertTrue(result.ingest_triggered)
        # Next run: the failed one is still pending (not in manifest) → retried.
        ex2 = FakeExtractor()
        result2 = run_extract(catalog=FakeCatalog(items), extractor=ex2, store=store, kb=kb)
        self.assertEqual(ex2.calls, ["bad"])
        self.assertEqual(result2.extracted, 1)

    def test_budget_bounds_paid_calls_and_never_tombstones_pending_work(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        items = [att(att_id=f"a{i}") for i in range(5)]
        result = run_extract(catalog=FakeCatalog(items), extractor=ex, store=store, kb=kb, max_per_run=2)
        self.assertEqual(result.extracted, 2)
        self.assertEqual(store.delete_calls, [])
        result2 = run_extract(catalog=FakeCatalog(items), extractor=ex, store=store, kb=kb, max_per_run=2)
        self.assertEqual(result2.extracted, 2)
        result3 = run_extract(catalog=FakeCatalog(items), extractor=ex, store=store, kb=kb, max_per_run=2)
        self.assertEqual(result3.extracted, 1)  # all five done across three nights

    def test_removed_attachment_tombstones_extracted_doc(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        result = run_extract(catalog=FakeCatalog([]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn("confluence/ENG/attachments/a1.md", store.objects)
        self.assertNotIn("confluence/ENG/attachments/a1.md.metadata.json", store.objects)

    def test_catalog_failure_aborts_before_tombstoning(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        with self.assertRaises(RuntimeError):
            run_extract(catalog=FakeCatalog(fail=True), extractor=ex, store=store, kb=kb)
        self.assertIn("confluence/ENG/attachments/a1.md", store.objects)
        self.assertEqual(store.delete_calls, [])

    def test_corrupt_manifest_fails_closed(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        store.objects[sync.MANIFEST_KEY] = b"{corrupt"
        with self.assertRaises(RuntimeError):
            run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)


if __name__ == "__main__":
    unittest.main()
