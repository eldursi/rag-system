"""GitLabSource over python-gitlab. Imported only by handler.py / live runs (not tests).

Scope discipline (ADR-0010, invariant #13): only the explicitly-allowlisted projects are read,
and only their Markdown files (optionally under allowed path prefixes). There is no "discover all
projects" path — a restricted repo can only be indexed by being added to ALLOWED_PROJECTS, which
requires source-owner approval. We never mirror GitLab ACLs; the corpus is employee-readable only.

Failure stance (Codex H1): if a project's tree cannot be enumerated we RAISE — a partial listing
would make the orchestrator tombstone real docs as deletions. A single file whose content fetch
fails is omitted from ``docs`` but kept in ``seen_keys`` so it is preserved, not tombstoned.
"""
from __future__ import annotations

import logging

from . import content
from .content import parse_front_matter, parse_identifiers
from .models import SourceDoc, SourceListing

log = logging.getLogger(__name__)

MARKDOWN_EXTENSIONS = (".md", ".markdown")


class GitLabEnumerationError(RuntimeError):
    """Raised when an allowlisted repo cannot be listed — fail the whole sync (no tombstoning)."""


def _is_markdown(path: str) -> bool:
    return path.lower().endswith(MARKDOWN_EXTENSIONS)


def _allowed_path(path: str, prefixes: tuple[str, ...]) -> bool:
    # Segment-boundary match (Codex M5): prefix "docs" must match "docs/x.md" but NOT
    # "docs-private/x.md". Treat each prefix as a path segment boundary.
    if not prefixes:
        return True
    for raw in prefixes:
        p = raw.rstrip("/")
        if path == p or path.startswith(p + "/"):
            return True
    return False


def _title_for(meta: dict[str, str], body: str, path: str) -> str:
    if meta.get("title"):
        return meta["title"]
    for line in body.splitlines():
        if line.startswith("# "):
            return line[2:].strip()
    return path.rsplit("/", 1)[-1]


class PyGitLabSource:
    def __init__(
        self,
        base_url: str,
        token: str,
        allowed_projects: tuple[str, ...],
        allowed_path_prefixes: tuple[str, ...],
    ) -> None:
        import gitlab  # lazy: keeps the dependency out of test collection

        self._gl = gitlab.Gitlab(url=base_url, private_token=token)
        self._allowed_projects = allowed_projects
        self._allowed_path_prefixes = allowed_path_prefixes

    def list_documents(self) -> SourceListing:
        docs: list[SourceDoc] = []
        seen_keys: set[str] = set()
        for project_path in self._allowed_projects:
            try:
                project = self._gl.projects.get(project_path)
                default_branch = getattr(project, "default_branch", "main") or "main"
                tree = list(self._iter_markdown_tree(project, default_branch))
            except Exception as exc:  # noqa: BLE001 - any enumeration failure must abort the sync
                # Fail closed: do NOT continue with a partial corpus (would tombstone real docs).
                raise GitLabEnumerationError(f"cannot enumerate {project_path}: {exc}") from exc

            for item in tree:
                path = item["path"]
                seen_keys.add(content.s3_key_for(project_path, path))
                doc = self._fetch_doc(project, project_path, default_branch, path)
                if doc is not None:
                    docs.append(doc)
        return SourceListing(docs=tuple(docs), seen_keys=frozenset(seen_keys))

    def _iter_markdown_tree(self, project, ref: str):
        # iterator=True streams pages lazily (does not buffer the whole tree in memory) — Codex L10.
        for item in project.repository_tree(ref=ref, recursive=True, iterator=True):
            if item.get("type") == "blob" and _is_markdown(item["path"]):
                if _allowed_path(item["path"], self._allowed_path_prefixes):
                    yield item

    def _fetch_doc(self, project, project_path: str, ref: str, path: str) -> SourceDoc | None:
        try:
            f = project.files.get(file_path=path, ref=ref)
            raw = f.decode().decode("utf-8")
        except Exception:  # noqa: BLE001 - a single unreadable file is preserved, not tombstoned
            log.exception("failed to read %s:%s; preserving prior state", project_path, path)
            return None
        meta, body = parse_front_matter(raw)
        identifiers = parse_identifiers(meta["identifiers"]) if "identifiers" in meta else ()
        url = f"{project.web_url}/-/blob/{ref}/{path}"
        return SourceDoc(
            path=path,
            repo=project_path,
            commit_sha=getattr(f, "last_commit_id", "") or getattr(f, "commit_id", "") or ref,
            content=raw,
            url=url,
            title=_title_for(meta, body, path),
            identifiers=identifiers,
        )
