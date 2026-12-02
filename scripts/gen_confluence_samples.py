"""Build the dev Confluence seed: run the hand-written sample pages through the real exporter.

Input: ``sample-confluence/pages.json`` and ``sample-confluence/bodies/<id>.html`` (page bodies in the
style of the REST v2 ``body-format=export_view``). Each page goes through the production path:
``ConfluenceHttpSource.read_page`` (fed a v2-shaped JSON reply instead of HTTP), ``ConfluenceAdapter`` and
``common.local_export.export_locally`` (the Lambda's scope path, in memory). The objects the engine writes under ``confluence/`` land in
``sample-confluence/corpus/`` with the same keys, so the seed bytes equal what a real sync writes.

Run from the repo root:  python3 scripts/gen_confluence_samples.py [--check]
``--check`` writes nothing and exits 1 when ``corpus/`` differs from the generated output.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ingestion"))

from common import engine
from common.local_export import export_locally  # noqa: E402
from confluence_export import content  # noqa: E402
from confluence_export.adapter import ConfluenceAdapter  # noqa: E402
from confluence_export.confluence_client import ConfluenceHttpSource  # noqa: E402
from confluence_export.models import PageSummary  # noqa: E402

SAMPLES = ROOT / "sample-confluence"
CORPUS = SAMPLES / "corpus"


class _MemoryStore:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)

    def put(self, key: str, body: bytes) -> None:
        engine.content_type_for(key)
        self.objects[key] = body

    def delete(self, key: str) -> None:
        self.objects.pop(key, None)


def _slug(title: str) -> str:
    return title.replace(" ", "+")


class _SampleSource:
    """A ConfluenceSource over pages.json; page reads go through the real ``read_page``."""

    def __init__(self, spec: dict) -> None:
        self._pages = spec["pages"]
        self.spaces = tuple(dict.fromkeys(p["space"] for p in self._pages))
        site = spec["site"]
        self._client = ConfluenceHttpSource(
            base_url=site.removesuffix("/wiki"), email="sample", api_token="sample", spaces=list(self.spaces)
        )
        replies = {p["id"]: self._reply(p, site) for p in self._pages}
        self._client._get_json = lambda url: (replies[url.split("/pages/")[1].split("?")[0]], {})

    @staticmethod
    def _reply(p: dict, site: str) -> dict:
        """The fields of a v2 ``GET /pages/{id}?body-format=export_view&include-labels=true`` reply that
        ``read_page`` reads."""
        body = (SAMPLES / "bodies" / f"{p['id']}.html").read_text(encoding="utf-8")
        labels = [{"name": "deprecated"}] if p["deprecated"] else []
        return {
            "id": p["id"],
            "title": p["title"],
            "parentId": p["parent_id"] or None,
            "version": {"number": p["version"], "createdAt": p["updated_at"]},
            "body": {"export_view": {"value": body, "representation": "export_view"}},
            "labels": {"results": labels},
            "_links": {"base": site, "webui": f"/spaces/{p['space']}/pages/{p['id']}/{_slug(p['title'])}"},
        }

    def space_id(self, space: str) -> str:
        return f"sample-{space}"

    def list_space(self, space: str, space_id: str) -> list[PageSummary]:
        return [
            PageSummary(space=p["space"], page_id=p["id"], version=p["version"], parent_id=p["parent_id"],
                        title=p["title"], deprecated=p["deprecated"])
            for p in self._pages if p["space"] == space
        ]

    def read_page(self, page: PageSummary):
        return self._client.read_page(page)


def generate() -> dict[str, bytes]:
    """Every object the engine writes under ``confluence/``, keyed by its path below that prefix."""
    spec = json.loads((SAMPLES / "pages.json").read_text(encoding="utf-8"))
    adapter = ConfluenceAdapter(_SampleSource(spec))
    store = _MemoryStore()
    result = export_locally(adapter, store, None)
    if not result.export_complete or result.held_back:
        raise SystemExit(f"sample export incomplete: held_back={result.held_back} stale={result.stale}")
    return {k.removeprefix(content.PAGE_PREFIX): v for k, v in store.objects.items()
            if k.startswith(content.PAGE_PREFIX)}


def main(argv: list[str]) -> int:
    objects = generate()
    on_disk = {str(p.relative_to(CORPUS)): p.read_bytes() for p in CORPUS.rglob("*") if p.is_file()} \
        if CORPUS.exists() else {}
    if "--check" in argv:
        if on_disk != objects:
            print("sample-confluence/corpus/ is stale: run python3 scripts/gen_confluence_samples.py")
            return 1
        print(f"sample-confluence/corpus/ matches the exporter ({len(objects)} objects)")
        return 0
    for rel in set(on_disk) - set(objects):
        (CORPUS / rel).unlink()
    for rel, body in sorted(objects.items()):
        path = CORPUS / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    print(f"wrote {len(objects)} objects to sample-confluence/corpus/")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
