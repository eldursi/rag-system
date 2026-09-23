"""Offline reproductions: existing production sync modules plus repository fakes.

Usage: python3 ingestion_repros.py /absolute/path/to/rag-system
No AWS calls or repository mutations. All corpus state is in memory.
"""
import sys
import json
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]).resolve() / 'ingestion'))
from tests.test_attachment_extract import FakeStore, FakeKb, FakeExtractor, FakeCatalog, att
from attachment_extract import sync

s, k = FakeStore(), FakeKb()
sync.run_extract(catalog=FakeCatalog([att()]), extractor=FakeExtractor(), store=s, kb=k)

class NoText:
    def extract(self, attachment):
        raise sync.TerminalExtractionError('no text')

r = sync.run_extract(catalog=FakeCatalog([att(version='2')]), extractor=NoText(), store=s, kb=k)
print('attachment text->no-text:', json.dumps({
    'old_text_exists': 'confluence/ENG/attachments/p1/a1.md' in s.objects,
    'tombstoned': r.tombstoned,
    'manifest': json.loads(s.objects[sync.MANIFEST_KEY]),
}))
sync.run_extract(catalog=FakeCatalog([]), extractor=NoText(), store=s, kb=k)
print('after source deletion old_text_exists:', 'confluence/ENG/attachments/p1/a1.md' in s.objects)

from tests.fakes import FakeStore as GitStore, FakeExactIndex, FakeKbSync, FakeGitLab
from gitlab_export.models import SourceDoc, Identifier
from gitlab_export.sync import run_sync
from gitlab_export.manifest import MANIFEST_KEY

s, e, k = GitStore(), FakeExactIndex(), FakeKbSync()
d = SourceDoc(path='old.md', repo='org/repo', commit_sha='a', content='Old content',
              url='https://example.invalid/old', title='Old doc',
              identifiers=(Identifier('route', '/old'),))
run_sync(FakeGitLab([d]), s, e, k)
s.objects[MANIFEST_KEY] = '{corrupt'
r = run_sync(FakeGitLab([]), s, e, k)
print('GitLab corrupt manifest+deleted source:', json.dumps({
    'old_text_exists': 'gitlab/org/repo/old.md' in s.objects,
    'exact_row_exists': 'route#/old' in e.rows,
    'tombstoned': r.tombstoned,
}))
