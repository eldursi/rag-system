"""GitLabSource over the GitLab REST API using only the Python standard library (urllib).

Imported only by handler.py / live runs (not tests, which use FakeGitLab). **Stdlib-only on
purpose:** the export Lambda ships via `Code.fromAsset` with NO bundling step (no Docker), so it
must not depend on third-party packages - `boto3` comes from the Lambda runtime, everything here
is stdlib. (That is why we hand-roll the few REST calls instead of using python-gitlab.)

Scope discipline (ADR-0010, invariant #13): only the explicitly-allowlisted projects are read,
and only their Markdown files (optionally under allowed path prefixes). No "discover all projects".

Requests (ticket 18, D-77; gitlab.com REST v4, ``read_api``): ``head`` reads the project (its
``default_branch``) and that branch (its HEAD commit) - 2 calls, all an unchanged project costs.
``compare`` asks ``repository/compare?from&to&straight=true`` for the changed paths. ``list_tree``
walks the whole tree with blob ids (the fallback). ``read_file`` reads one file at the HEAD SHA.

Failure stance (Codex H1, ticket 07): ``head`` or ``list_tree`` failing after retries raises
``ProjectUnreadable``, never a partial tree, so the adapter keeps the project's documents. A failed
or truncated compare returns ``None`` and the adapter walks the tree instead. A single file whose
content fetch fails reads as ``None`` (unread, preserved). Every request goes through
``common.retry`` first (D-61); a file that is not UTF-8 or over 1 MB raises
``PermanentDocumentError`` with its blob id so the engine quarantines it.
"""
from __future__ import annotations

import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from common.engine import readable_text
from common.retry import RetryPolicy

from .content import parse_front_matter, parse_identifiers
from .models import Diff, GitLabEnumerationError, GitLabFile, ProjectHead, ProjectUnreadable, SourceDoc

log = logging.getLogger(__name__)

__all__ = ["GitLabEnumerationError", "GitLabHttpSource", "in_scope"]

# Owner constraint (2026-07-16): consume ONLY `.md` file changes from GitLab. `.markdown` and every
# other extension are deliberately excluded - do not broaden this without an explicit owner decision.
MARKDOWN_EXTENSIONS = (".md",)
_PER_PAGE = 100
_TIMEOUT_SECONDS = 30
_READ_ERRORS = (urllib.error.URLError, OSError, ValueError, KeyError, TypeError)


def _is_markdown(path: str) -> bool:
    return path.lower().endswith(MARKDOWN_EXTENSIONS)


def _allowed_path(path: str, prefixes: tuple[str, ...]) -> bool:
    # Segment-boundary match (Codex M5): prefix "docs" matches "docs/x.md" but NOT "docs-private/".
    if not prefixes:
        return True
    return any(path == p.rstrip("/") or path.startswith(p.rstrip("/") + "/") for p in prefixes)


def in_scope(path: str, prefixes: tuple[str, ...]) -> bool:
    """A ``.md`` file under an allowed path prefix (no prefixes = the whole repo)."""
    return _is_markdown(path) and _allowed_path(path, prefixes)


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
        retry: RetryPolicy | None = None,  # one policy per run: it holds the run's retry budget
    ) -> None:
        # Validate the base URL (Codex Low/SSRF): require a plain https URL with a host and no
        # embedded credentials/query/fragment - we only ever hit `<base>/api/v4/...`.
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.query or parsed.fragment:
            raise ValueError(f"GITLAB_BASE_URL must be a plain https URL, got {base_url!r}")
        self._api = f"{base_url.rstrip('/')}/api/v4"
        self._token = token
        self.projects = tuple(allowed_projects)
        self._allowed_path_prefixes = tuple(allowed_path_prefixes)
        self._retry = retry or RetryPolicy()

    # --- HTTP helpers -------------------------------------------------------
    def _request(self, path: str, params: dict[str, str] | None = None):
        url = f"{self._api}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"PRIVATE-TOKEN": self._token, "Accept": "application/json"})
        return urllib.request.urlopen(req, timeout=_TIMEOUT_SECONDS)  # noqa: S310 - validated https base (see __init__)

    def _get_json(self, path: str, params: dict[str, str] | None = None):
        return self._retry.call(lambda: self._get_json_once(path, params))

    def _get_json_once(self, path: str, params: dict[str, str] | None = None):
        # Return the raw header object (http.client.HTTPMessage) - its `.get()` is CASE-INSENSITIVE,
        # so pagination works even if a proxy lower-cases `X-Next-Page` (Codex High). A plain dict
        # would be case-sensitive and silently stop after page 1, tombstoning page>1 docs.
        with self._request(path, params) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            headers = resp.headers
        return body, headers

    @staticmethod
    def _project_id(project_path: str) -> str:
        return urllib.parse.quote(project_path, safe="")  # GitLab accepts URL-encoded path as :id

    # --- GitLabSource -------------------------------------------------------
    def in_scope(self, path: str) -> bool:
        return in_scope(path, self._allowed_path_prefixes)

    def head(self, project: str) -> ProjectHead:
        pid = self._project_id(project)
        try:
            info, _ = self._get_json(f"/projects/{pid}")
            branch = info.get("default_branch") or "main"
            ref, _ = self._get_json(f"/projects/{pid}/repository/branches/{urllib.parse.quote(branch, safe='')}")
            sha = ref["commit"]["id"]
            if not isinstance(sha, str) or not sha:
                raise ValueError(f"branch {branch} has no commit id")
        except _READ_ERRORS as exc:
            log.error("cannot read the head of %s after retries: %s", project, exc)
            raise ProjectUnreadable(str(exc)) from exc
        return ProjectHead(branch, sha, str(info.get("web_url", "")))

    def compare(self, project: str, from_sha: str, to_sha: str) -> tuple[Diff, ...] | None:
        """The paths changed between the two commits, or ``None`` when the tree must be walked:
        compare failed (a 404 when ``from`` is gone, any other error after retries) or reported
        ``compare_timeout`` (its size or time limit was hit, so the diffs may be incomplete)."""
        try:
            body, _ = self._get_json(
                f"/projects/{self._project_id(project)}/repository/compare",
                {"from": from_sha, "to": to_sha, "straight": "true"},
            )
            if body.get("compare_timeout"):
                log.warning("compare %s %s..%s timed out; walking the tree", project, from_sha, to_sha)
                return None
            raw = body["diffs"]
            if not isinstance(raw, list):
                raise ValueError("compare response has no diffs list")
            return tuple(
                Diff(
                    old_path=str(d["old_path"]),
                    new_path=str(d["new_path"]),
                    new_file=d.get("new_file") is True,
                    renamed_file=d.get("renamed_file") is True,
                    deleted_file=d.get("deleted_file") is True,
                )
                for d in raw
            )
        except _READ_ERRORS as exc:
            log.warning("compare %s %s..%s failed (%s); walking the tree", project, from_sha, to_sha, exc)
            return None

    def list_tree(self, project: str, head: ProjectHead) -> tuple[GitLabFile, ...]:
        """Every allowlisted ``.md`` blob at HEAD with its blob id - never a partial tree."""
        pid = self._project_id(project)
        files: list[GitLabFile] = []
        page = "1"
        try:
            while page:
                batch, headers = self._get_json(
                    f"/projects/{pid}/repository/tree",
                    {"recursive": "true", "ref": head.sha, "per_page": str(_PER_PAGE), "page": page},
                )
                for item in batch:
                    p = item.get("path", "")
                    if item.get("type") == "blob" and self.in_scope(p):
                        files.append(GitLabFile(project, p, str(item.get("id", "")), head.branch, head.web_url, head.sha))
                page = headers.get("X-Next-Page", "") or ""  # GitLab pagination: empty when done
        except _READ_ERRORS as exc:
            # This project only: none of its files are listed, so none are tombstoned (ticket 07).
            log.error("cannot enumerate %s after retries: %s", project, exc)
            raise ProjectUnreadable(str(exc)) from exc
        return tuple(files)

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        project_path, ref, web_url, path = file.repo, file.ref, file.web_url, file.path
        try:
            file_id = urllib.parse.quote(path, safe="")
            payload, _ = self._get_json(
                f"/projects/{self._project_id(project_path)}/repository/files/{file_id}",
                {"ref": file.commit or ref},
            )
            # Require real base64 string content (Codex Medium): a missing/malformed `content` must
            # PRESERVE the prior doc (fall to the except → None), not overwrite it with empty text.
            encoded = payload.get("content")
            if not isinstance(encoded, str):
                raise ValueError(f"file {path} response has no string content")
            data = base64.b64decode(encoded, validate=True)  # binascii.Error ⊂ ValueError
        except (urllib.error.URLError, OSError, ValueError, KeyError):
            # A single unreadable/malformed file is preserved (stays in seen_keys), not tombstoned.
            log.exception("failed to read %s:%s; preserving prior state", project_path, path)
            return None
        blob_id = str(payload.get("blob_id") or file.blob_id)
        raw = readable_text(data, project_path, path, blob_id)  # not UTF-8 or over 1 MB: quarantined
        meta, body = parse_front_matter(raw)
        identifiers = parse_identifiers(meta["identifiers"]) if "identifiers" in meta else ()
        # Percent-encode ref/path so citation URLs survive spaces, '#', '?' in branch/file names.
        blob = f"{urllib.parse.quote(ref, safe='')}/{urllib.parse.quote(path, safe='/')}"
        return SourceDoc(
            path=path,
            repo=project_path,
            commit_sha=payload.get("last_commit_id", "") or ref,
            content=raw,
            url=f"{web_url}/-/blob/{blob}" if web_url else blob,
            title=_title_for(meta, body, path),
            identifiers=identifiers,
            blob_id=blob_id,
        )
