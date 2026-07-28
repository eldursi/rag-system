"""Unit tests for attachment text extraction - in-memory fakes, zero AWS calls. Covers:
version-gated idempotency (BDA is paid - never re-extract unchanged), per-attachment fail-soft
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
        doc = store.objects["confluence/ENG/attachments/p1/a1.md"]
        self.assertIn(b"Extracted text of diagram.png", doc)
        self.assertIn(b"pages/p1", doc)  # attribution to the source page
        sidecar = json.loads(store.objects["confluence/ENG/attachments/p1/a1.md.metadata.json"])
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

    def test_deprecation_change_refreshes_sidecar_without_re_extraction(self):
        """Codex High: a page's deprecation flip must reach the extracted-doc sidecar WITHOUT a
        second paid BDA call (same attachment version)."""
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        deprecated_att = CapturedAttachment(
            key="confluence-attachments/ENG/p1/a1-diagram.png", space="ENG", page_id="p1",
            attachment_id="a1", filename="diagram.png", media_type="image/png", version="1",
            page_url="https://x.atlassian.net/wiki/spaces/ENG/pages/p1", deprecated=True,
        )
        result = run_extract(catalog=FakeCatalog([deprecated_att]), extractor=ex, store=store, kb=kb)
        self.assertEqual(ex.calls, ["a1"])  # NO second BDA call
        self.assertEqual(result.sidecars_refreshed, 1)
        self.assertIn(b'"booleanValue":true', store.objects["confluence/ENG/attachments/p1/a1.md.metadata.json"])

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
        self.assertNotIn("confluence/ENG/attachments/p1/a1.md", store.objects)
        self.assertNotIn("confluence/ENG/attachments/p1/a1.md.metadata.json", store.objects)

    def test_catalog_failure_aborts_before_tombstoning(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        with self.assertRaises(RuntimeError):
            run_extract(catalog=FakeCatalog(fail=True), extractor=ex, store=store, kb=kb)
        self.assertIn("confluence/ENG/attachments/p1/a1.md", store.objects)
        self.assertEqual(store.delete_calls, [])

    def test_corrupt_manifest_fails_closed(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        store.objects[sync.MANIFEST_KEY] = b"{corrupt"
        with self.assertRaises(RuntimeError):
            run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)

    def test_malformed_manifest_entry_fails_closed(self):
        # Codex 019f60c8 Medium #4: an entry without a valid key must abort BEFORE any paid call.
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        store.objects[sync.MANIFEST_KEY] = json.dumps({"ENG:p1:a1": {"version": "1"}}).encode()
        with self.assertRaises(RuntimeError):
            run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        self.assertEqual(ex.calls, [])

    def test_page_move_keeps_the_new_extraction(self):
        # Codex 019f60c8 High #1: attachment a1 moves from p1 to p2 - the old page's tombstone
        # must not delete the new page's extraction, and the new location must be extracted.
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att(page_id="p1")]), extractor=ex, store=store, kb=kb)
        result = run_extract(catalog=FakeCatalog([att(page_id="p2")]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.extracted, 1)
        self.assertEqual(result.tombstoned, 1)  # the old page's doc goes
        self.assertIn("confluence/ENG/attachments/p2/a1.md", store.objects)
        self.assertNotIn("confluence/ENG/attachments/p1/a1.md", store.objects)

    def test_duplicate_extracted_doc_key_is_surfaced_not_overwritten(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        items = [att(), att(filename="copy.png")]  # same space/page/attachment_id → same doc key
        result = run_extract(catalog=FakeCatalog(items), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.extracted, 1)
        self.assertEqual(len(result.failed), 1)
        self.assertIn("duplicate extracted-doc key", result.failed[0])

    def test_manifest_checkpoints_after_every_paid_call(self):
        # Codex 019f60c8 High #2: a timeout after successful paid calls must not lose them.
        class CountingStore(FakeStore):
            def __init__(self):
                super().__init__()
                self.manifest_writes = 0

            def put(self, key, body):
                if key == sync.MANIFEST_KEY:
                    self.manifest_writes += 1
                super().put(key, body)

        store, kb, ex = CountingStore(), FakeKb(), FakeExtractor()
        run_extract(catalog=FakeCatalog([att(att_id="a1"), att(att_id="a2")]), extractor=ex, store=store, kb=kb)
        self.assertGreaterEqual(store.manifest_writes, 2)  # one checkpoint per success (+ final)

    def test_out_of_wall_clock_defers_without_paid_calls_or_tombstones(self):
        store, kb, ex = FakeStore(), FakeKb(), FakeExtractor()
        result = run_extract(
            catalog=FakeCatalog([att()]),
            extractor=ex,
            store=store,
            kb=kb,
            time_remaining=lambda: 10.0,  # less than one job + safety margin
        )
        self.assertEqual(result.deferred, 1)
        self.assertEqual(ex.calls, [])
        self.assertEqual(store.delete_calls, [])
        self.assertTrue(result.ingest_triggered)

    def test_terminal_no_text_is_recorded_and_never_re_billed(self):
        # Codex 019f60c8 Medium #3: a genuinely text-free image must not cost money every night.
        class NoTextExtractor(FakeExtractor):
            def extract(self, attachment):
                self.calls.append(attachment.attachment_id)
                raise sync.TerminalExtractionError("no text in image")

        store, kb = FakeStore(), FakeKb()
        ex = NoTextExtractor()
        result = run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result.no_text, 1)
        result2 = run_extract(catalog=FakeCatalog([att()]), extractor=ex, store=store, kb=kb)
        self.assertEqual(result2.unchanged, 1)
        self.assertEqual(ex.calls, ["a1"])  # exactly one paid call ever for this version
        # A version bump re-tries.
        run_extract(catalog=FakeCatalog([att(version="2")]), extractor=ex, store=store, kb=kb)
        self.assertEqual(ex.calls, ["a1", "a1"])


if __name__ == "__main__":
    unittest.main()


class TestExtractSidecarFreshness(unittest.TestCase):
    """Slice 5: extracted-text sidecars carry `deprecated` so every indexed doc has it."""

    def test_sidecar_carries_deprecated_false_by_default(self):
        self.assertIn(
            '"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}',
            sync.build_sidecar(att()),
        )

    def test_sidecar_inherits_page_deprecation(self):
        deprecated_att = CapturedAttachment(
            key="confluence-attachments/ENG/p1/a1-x.png", space="ENG", page_id="p1",
            attachment_id="a1", filename="x.png", media_type="image/png", version="1",
            page_url="https://x/wiki/1", deprecated=True,
        )
        self.assertIn('"booleanValue":true', sync.build_sidecar(deprecated_att))
