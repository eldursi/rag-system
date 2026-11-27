"""Build the dev GitLab seed sidecars: run the sample pages through the real exporter.

Input: ``sample-corpus/**/*.md``. Each page declares ``title:``, an optional ``identifiers:``, a
``status: deprecated`` where it applies, and a ``date:`` in front matter, as a GitLab author would.
Each page goes through the production path: ``GitLabHttpSource`` (fed GitLab-shaped JSON replies
instead of HTTP), ``GitLabAdapter`` and ``engine.export_batch``. The ``.metadata.json`` objects the
engine writes for project ``meridian/handbook`` land next to each page as ``<page>.md.metadata.json``,
so the seed sidecars equal what a real sync writes. The seed deploys the ``.md`` files as they are.

Run from the repo root:  python3 scripts/gen_seed_sidecars.py [--check]
``--check`` writes nothing and exits 1 when a committed sidecar differs from the generated output.
"""
from __future__ import annotations

import base64
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ingestion"))

from common import engine  # noqa: E402
from gitlab_export import content  # noqa: E402
from gitlab_export.adapter import GitLabAdapter  # noqa: E402
from gitlab_export.gitlab_client import GitLabHttpSource  # noqa: E402

CORPUS = ROOT / "sample-corpus"
# The seed deploys sample-corpus/<path> under gitlab/<PROJECT>/<path> (infra SeedCorpus), so the
# citation URL uses the same project.
GITLAB = "https://gitlab.example.com"
PROJECT = "meridian/handbook"
SEED_COMMIT = "seed0000000000000000000000000000000000000"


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


class _NoExactRows:
    """The engine needs an exact index for declared identifiers; the sidecars do not use it."""

    def put_identifier(self, identifier, origin) -> None:
        pass

    def delete_identifier(self, identifier) -> None:
        pass


def _pages() -> dict[str, bytes]:
    return {p.relative_to(CORPUS).as_posix(): p.read_bytes() for p in sorted(CORPUS.rglob("*.md"))}


def _source(pages: dict[str, bytes]) -> GitLabHttpSource:
    """The real HTTP source; ``_get_json`` answers the 4 GitLab REST calls from ``pages``."""
    source = GitLabHttpSource(GITLAB, "sample", (PROJECT,), ())
    pid = urllib.parse.quote(PROJECT, safe="")
    files = f"/projects/{pid}/repository/files/"

    def get_json(path: str, params: dict[str, str] | None = None):
        if path == f"/projects/{pid}":
            return {"default_branch": "main", "web_url": f"{GITLAB}/{PROJECT}"}, {}
        if path == f"/projects/{pid}/repository/branches/main":
            return {"commit": {"id": SEED_COMMIT}}, {}
        if path == f"/projects/{pid}/repository/tree":
            return [{"type": "blob", "path": rel, "id": f"seed-{rel}"} for rel in pages], {}
        if path.startswith(files):
            rel = urllib.parse.unquote(path.removeprefix(files))
            return {"content": base64.b64encode(pages[rel]).decode(), "last_commit_id": SEED_COMMIT,
                    "blob_id": f"seed-{rel}"}, {}
        raise AssertionError(f"unexpected GitLab call {path}")

    source._get_json = get_json
    return source


def generate() -> dict[str, bytes]:
    """Every sidecar the engine writes for the sample pages, keyed by its path below ``sample-corpus/``."""
    adapter = GitLabAdapter(_source(_pages()))
    store = _MemoryStore()
    result = engine.export_batch(adapter, store, _NoExactRows(), adapter.scopes, lambda: None)
    if not result.export_complete or result.quarantined:
        raise SystemExit(f"seed export incomplete: quarantined={result.quarantined} stale={result.stale}")
    prefix = content.s3_key_for(PROJECT, "")
    return {k.removeprefix(prefix): v for k, v in store.objects.items()
            if k.startswith(prefix) and k.endswith(engine.SIDECAR_SUFFIX)}


def main(argv: list[str]) -> int:
    objects = generate()
    on_disk = {p.relative_to(CORPUS).as_posix(): p.read_bytes() for p in CORPUS.rglob("*" + engine.SIDECAR_SUFFIX)}
    if "--check" in argv:
        if on_disk != objects:
            print("sample-corpus/ sidecars are stale: run python3 scripts/gen_seed_sidecars.py")
            return 1
        print(f"sample-corpus/ sidecars match the exporter ({len(objects)} sidecars)")
        return 0
    for rel in set(on_disk) - set(objects):
        (CORPUS / rel).unlink()
    for rel, body in sorted(objects.items()):
        (CORPUS / rel).write_bytes(body)
    print(f"wrote {len(objects)} sidecars under sample-corpus/")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
