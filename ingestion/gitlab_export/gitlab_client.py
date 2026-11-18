"""GitLabSource over the GitLab REST API using only the Python standard library (urllib).

Imported only by handler.py / live runs (not tests, which use FakeGitLab). **Stdlib-only on
purpose:** the export Lambda ships via `Code.fromAsset` with NO bundling step (no Docker), so it
must not depend on third-party packages - `boto3` comes from the Lambda runtime, everything here
is stdlib. (That is why we hand-roll the few REST calls instead of using python-gitlab.)

Scope discipline (ADR-0010, invariant #13): only the explicitly-allowlisted projects are read,
and only their Markdown files (optionally under allowed path prefixes). No "discover all projects".

Failure stance (Codex H1, ticket 07): a project whose tree cannot be enumerated after retries is
reported in ``FileListing.stale`` and contributes no files, so the adapter keeps its stored
documents (never a partial tree, which would tombstone real docs). When EVERY allowlisted project
fails (a revoked token, GitLab down) we RAISE, so the run fails closed. A single file whose content fetch fails reads
as ``None`` and stays in ``seen_keys`` so it is preserved, not tombstoned. Every request goes
through ``common.retry`` first (D-61); a file that is not UTF-8 or over 1 MB raises
``PermanentDocumentError`` so the engine quarantines it.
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

from . import content
from .content import parse_front_matter, parse_identifiers
from .models import FileListing, GitLabFile, SourceDoc

log = logging.getLogger(__name__)

# Owner constraint (2026-07-16): consume ONLY `.md` file changes from GitLab. `.markdown` and every
# other extension are deliberately excluded - do not broaden this without an explicit owner decision.
MARKDOWN_EXTENSIONS = (".md",)
_PER_PAGE = 100
_TIMEOUT_SECONDS = 30


class GitLabEnumerationError(RuntimeError):
    """Raised when an allowlisted repo cannot be listed - fail the whole sync (no tombstoning)."""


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
        retry: RetryPolicy | None = None,  # one policy per run: it holds the run's retry budget
    ) -> None:
        # Validate the base URL (Codex Low/SSRF): require a plain https URL with a host and no
        # embedded credentials/query/fragment - we only ever hit `<base>/api/v4/...`.
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.query or parsed.fragment:
            raise ValueError(f"GITLAB_BASE_URL must be a plain https URL, got {base_url!r}")
        self._api = f"{base_url.rstrip('/')}/api/v4"
        self._token = token
        self._allowed_projects = allowed_projects
        self._allowed_path_prefixes = allowed_path_prefixes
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
    def list_files(self) -> FileListing:
        files: list[GitLabFile] = []
        stale: dict[str, str] = {}
        for project_path in self._allowed_projects:
            pid = self._project_id(project_path)
            try:
                project, _ = self._get_json(f"/projects/{pid}")
                ref = project.get("default_branch") or "main"
                web_url = project.get("web_url", "")
                tree = self._list_markdown_tree(pid, ref)
            except (urllib.error.URLError, OSError, ValueError, KeyError) as exc:
                # This project only: none of its files are listed, so none are tombstoned (ticket 07).
                log.error("cannot enumerate %s after retries: %s", project_path, exc)
                stale[project_path] = str(exc)
                continue

            files.extend(GitLabFile(project_path, path, blob_id, ref, web_url) for path, blob_id in tree)
        if stale and len(stale) == len(self._allowed_projects):
            # Fail closed: nothing could be listed, so this is an outage, not one broken project.
            raise GitLabEnumerationError(f"cannot enumerate any allowlisted project: {stale}")
        return FileListing(
            files=tuple(files),
            seen_keys=frozenset(content.s3_key_for(f.repo, f.path) for f in files),
            stale=stale,
        )

    def _list_markdown_tree(self, pid: str, ref: str) -> list[tuple[str, str]]:
        """(path, blob id) of every allowlisted ``.md`` blob."""
        paths: list[tuple[str, str]] = []
        page = "1"
        while page:
            batch, headers = self._get_json(
                f"/projects/{pid}/repository/tree",
                {"recursive": "true", "ref": ref, "per_page": str(_PER_PAGE), "page": page},
            )
            for item in batch:
                p = item.get("path", "")
                if item.get("type") == "blob" and _is_markdown(p) and _allowed_path(p, self._allowed_path_prefixes):
                    paths.append((p, str(item.get("id", ""))))
            page = headers.get("X-Next-Page", "") or ""  # GitLab pagination: empty when done
        return paths

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        project_path, ref, web_url, path = file.repo, file.ref, file.web_url, file.path
        try:
            file_id = urllib.parse.quote(path, safe="")
            payload, _ = self._get_json(
                f"/projects/{self._project_id(project_path)}/repository/files/{file_id}", {"ref": ref}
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
        raw = readable_text(data, project_path, path)  # not UTF-8 or over 1 MB: quarantined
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
        )
