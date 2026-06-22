"""GitLabSource over the GitLab REST API using only the Python standard library (urllib).

Imported only by handler.py / live runs (not tests, which use FakeGitLab). **Stdlib-only on
purpose:** the export Lambda ships via `Code.fromAsset` with NO bundling step (no Docker), so it
must not depend on third-party packages — `boto3` comes from the Lambda runtime, everything here
is stdlib. (That is why we hand-roll the few REST calls instead of using python-gitlab.)

Scope discipline (ADR-0010, invariant #13): only the explicitly-allowlisted projects are read,
and only their Markdown files (optionally under allowed path prefixes). No "discover all projects".

Failure stance (Codex H1): if a project's tree cannot be enumerated we RAISE — a partial listing
would make the orchestrator tombstone real docs. A single file whose content fetch fails is
omitted from ``docs`` but kept in ``seen_keys`` so it is preserved, not tombstoned.
"""
from __future__ import annotations

import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from . import content
from .content import parse_front_matter, parse_identifiers
from .models import SourceDoc, SourceListing

log = logging.getLogger(__name__)

MARKDOWN_EXTENSIONS = (".md", ".markdown")
_PER_PAGE = 100
_TIMEOUT_SECONDS = 30


class GitLabEnumerationError(RuntimeError):
    """Raised when an allowlisted repo cannot be listed — fail the whole sync (no tombstoning)."""


def _is_markdown(path: str) -> bool:
    return path.lower().endswith(MARKDOWN_EXTENSIONS)


def _allowed_path(path: str, prefixes: tuple[str, ...]) -> bool:
    # Segment-boundary match (Codex M5): prefix "docs" matches "docs/x.md" but NOT "docs-private/".
    if not prefixes:
        return True
    return any(path == p.rstrip("/") or path.startswith(p.rstrip("/") + "/") for p in prefixes)


def _title_for(meta: dict[str, str], body: str, path: str) -> str:
    if meta.get("title"):
        return meta["title"]
    for line in body.splitlines():
        if line.startswith("# "):
            return line[2:].strip()
    return path.rsplit("/", 1)[-1]


class GitLabHttpSource:
    """Reads employee-readable Markdown from allowlisted GitLab projects via the REST API."""

    def __init__(
        self,
        base_url: str,
        token: str,
        allowed_projects: tuple[str, ...],
        allowed_path_prefixes: tuple[str, ...],
    ) -> None:
        self._api = f"{base_url.rstrip('/')}/api/v4"
        self._token = token
        self._allowed_projects = allowed_projects
        self._allowed_path_prefixes = allowed_path_prefixes

    # --- HTTP helpers -------------------------------------------------------
    def _request(self, path: str, params: dict[str, str] | None = None):
        url = f"{self._api}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"PRIVATE-TOKEN": self._token, "Accept": "application/json"})
        return urllib.request.urlopen(req, timeout=_TIMEOUT_SECONDS)  # noqa: S310 - fixed https API base

    def _get_json(self, path: str, params: dict[str, str] | None = None):
        with self._request(path, params) as resp:
            return json.loads(resp.read().decode("utf-8")), dict(resp.headers)

    @staticmethod
    def _project_id(project_path: str) -> str:
        return urllib.parse.quote(project_path, safe="")  # GitLab accepts URL-encoded path as :id

    # --- GitLabSource -------------------------------------------------------
    def list_documents(self) -> SourceListing:
        docs: list[SourceDoc] = []
        seen_keys: set[str] = set()
        for project_path in self._allowed_projects:
            pid = self._project_id(project_path)
            try:
                project, _ = self._get_json(f"/projects/{pid}")
                ref = project.get("default_branch") or "main"
                web_url = project.get("web_url", "")
                tree = self._list_markdown_tree(pid, ref)
            except (urllib.error.URLError, OSError, ValueError, KeyError) as exc:
                # Fail closed: do NOT continue with a partial corpus (would tombstone real docs).
                raise GitLabEnumerationError(f"cannot enumerate {project_path}: {exc}") from exc

            for item_path in tree:
                seen_keys.add(content.s3_key_for(project_path, item_path))
                doc = self._fetch_doc(pid, project_path, ref, web_url, item_path)
                if doc is not None:
                    docs.append(doc)
        return SourceListing(docs=tuple(docs), seen_keys=frozenset(seen_keys))

    def _list_markdown_tree(self, pid: str, ref: str) -> list[str]:
        paths: list[str] = []
        page = "1"
        while page:
            batch, headers = self._get_json(
                f"/projects/{pid}/repository/tree",
                {"recursive": "true", "ref": ref, "per_page": str(_PER_PAGE), "page": page},
            )
            for item in batch:
                p = item.get("path", "")
                if item.get("type") == "blob" and _is_markdown(p) and _allowed_path(p, self._allowed_path_prefixes):
                    paths.append(p)
            page = headers.get("X-Next-Page", "") or ""  # GitLab pagination: empty when done
        return paths

    def _fetch_doc(self, pid: str, project_path: str, ref: str, web_url: str, path: str) -> SourceDoc | None:
        try:
            file_id = urllib.parse.quote(path, safe="")
            payload, _ = self._get_json(f"/projects/{pid}/repository/files/{file_id}", {"ref": ref})
            raw = base64.b64decode(payload.get("content", "")).decode("utf-8")
        except (urllib.error.URLError, OSError, ValueError, KeyError):
            # A single unreadable file is preserved (stays in seen_keys), not tombstoned.
            log.exception("failed to read %s:%s; preserving prior state", project_path, path)
            return None
        meta, body = parse_front_matter(raw)
        identifiers = parse_identifiers(meta["identifiers"]) if "identifiers" in meta else ()
        return SourceDoc(
            path=path,
            repo=project_path,
            commit_sha=payload.get("last_commit_id", "") or ref,
            content=raw,
            url=f"{web_url}/-/blob/{ref}/{path}" if web_url else f"{ref}/{path}",
            title=_title_for(meta, body, path),
            identifiers=identifiers,
        )
