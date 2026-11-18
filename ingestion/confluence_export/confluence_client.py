"""Stdlib-only Confluence Cloud REST client (urllib - same no-Docker/no-bundling rule as the
GitLab client). Read-only. Fail-closed: ANY listing failure raises, so the sync aborts before
tombstoning (an API hiccup must never mass-delete the corpus).

[VERIFY at first live run - docs/10 slice]: pagination against the real tenant, attachment
download redirects, and whether the selected spaces need extra expansions. Auth is Confluence
Cloud Basic auth (email + API token).
"""
from __future__ import annotations

import base64
import json
import urllib.parse
import urllib.request

from common.retry import RetryPolicy

from .models import ConfluenceAttachment, ConfluencePage

_PAGE_LIMIT = 50
_MAX_PAGES = 10_000  # loop guard: a runaway pagination bug must not spin forever


def _require_results(payload: dict, what: str) -> list:
    """A listing response without a well-formed `results` list is MALFORMED, not empty. Treating
    it as empty would silently produce a partial listing and tombstone real pages (fail closed -
    Codex review 019f609c, Medium #4)."""
    results = payload.get("results")
    if not isinstance(results, list):
        raise RuntimeError(f"malformed Confluence response for {what}: missing 'results' list")
    return results


class ConfluenceHttpSource:
    def __init__(
        self, *, base_url: str, email: str, api_token: str, spaces: list[str], retry: RetryPolicy | None = None
    ) -> None:
        self._retry = retry or RetryPolicy()  # one policy per run: it holds the run's retry budget
        if not spaces:
            raise ValueError("Confluence export requires at least one allowlisted space (ADR-0010: closed by default)")
        base = base_url.rstrip("/")
        # Tolerate a base URL configured WITH the /wiki suffix - paths below add /wiki themselves,
        # and a double /wiki/wiki 404s every call (Codex review 019f609c, Low #6).
        if base.endswith("/wiki"):
            base = base[: -len("/wiki")]
        self._base = base
        self._auth = base64.b64encode(f"{email}:{api_token}".encode("utf-8")).decode("ascii")
        self._spaces = spaces

    # -- ConfluenceSource protocol -------------------------------------------------------------
    def list_pages(self) -> list[ConfluencePage]:
        pages: list[ConfluencePage] = []
        for space in self._spaces:
            start = 0
            for _ in range(_MAX_PAGES // _PAGE_LIMIT):
                params = urllib.parse.urlencode(
                    {
                        "type": "page",
                        "spaceKey": space,
                        "status": "current",
                        # metadata.labels added for freshness (slice 5): the 'deprecated' label +
                        # version.when come back inline, so no extra per-page request.
                        "expand": "body.storage,version,metadata.labels",
                        "limit": _PAGE_LIMIT,
                        "start": start,
                    }
                )
                payload = self._get_json(f"/wiki/rest/api/content?{params}")
                results = _require_results(payload, f"page listing for space {space}")
                for item in results:
                    web = ((item.get("_links") or {}).get("webui")) or ""
                    version = item.get("version") or {}
                    labels = (((item.get("metadata") or {}).get("labels") or {}).get("results")) or []
                    deprecated = any(str((lbl or {}).get("name", "")).lower() == "deprecated" for lbl in labels)
                    pages.append(
                        ConfluencePage(
                            space=space,
                            page_id=str(item["id"]),
                            title=str(item.get("title", "")),
                            version=int(version.get("number") or 0),
                            url=f"{self._base}/wiki{web}" if web else f"{self._base}/wiki/pages/{item['id']}",
                            body_html=str((((item.get("body") or {}).get("storage") or {}).get("value")) or ""),
                            updated_at=str(version.get("when") or ""),
                            deprecated=deprecated,
                        )
                    )
                if len(results) < _PAGE_LIMIT:
                    break
                start += _PAGE_LIMIT
            else:
                # Loop guard exhausted mid-pagination: the listing is INCOMPLETE. Returning it
                # would tombstone every page beyond the guard - fail closed instead (Codex #4).
                raise RuntimeError(f"space {space} exceeded the pagination guard ({_MAX_PAGES} pages); refusing a partial listing")
        return pages

    def list_attachments(self, page: ConfluencePage) -> list[ConfluenceAttachment]:
        attachments: list[ConfluenceAttachment] = []
        start = 0
        for _ in range(_MAX_PAGES // _PAGE_LIMIT):
            params = urllib.parse.urlencode({"expand": "version", "limit": _PAGE_LIMIT, "start": start})
            payload = self._get_json(f"/wiki/rest/api/content/{page.page_id}/child/attachment?{params}")
            results = _require_results(payload, f"attachment listing for page {page.page_id}")
            for item in results:
                download = ((item.get("_links") or {}).get("download")) or ""
                attachments.append(
                    ConfluenceAttachment(
                        space=page.space,
                        page_id=page.page_id,
                        attachment_id=str(item["id"]),
                        filename=str(item.get("title", "attachment")),
                        media_type=str(((item.get("metadata") or {}).get("mediaType")) or (item.get("extensions") or {}).get("mediaType") or ""),
                        version=int(((item.get("version") or {}).get("number")) or 0),
                        download_path=download,
                    )
                )
            if len(results) < _PAGE_LIMIT:
                break
            start += _PAGE_LIMIT
        else:
            raise RuntimeError(f"page {page.page_id} exceeded the attachment pagination guard; refusing a partial listing")
        return attachments

    def download_attachment(self, att: ConfluenceAttachment) -> bytes:
        if not att.download_path:
            raise RuntimeError(f"attachment {att.attachment_id} has no download link")
        return self._get_bytes(f"/wiki{att.download_path}" if not att.download_path.startswith("/wiki") else att.download_path)

    # -- HTTP ------------------------------------------------------------------------------------
    def _request(self, path: str) -> urllib.request.Request:
        return urllib.request.Request(
            f"{self._base}{path}",
            headers={"Authorization": f"Basic {self._auth}", "Accept": "application/json"},
        )

    def _get_json(self, path: str) -> dict:
        return json.loads(self._get(path, 30).decode("utf-8"))

    def _get_bytes(self, path: str) -> bytes:
        return self._get(path, 60)

    def _get(self, path: str, timeout: int) -> bytes:
        # Transient errors (5xx, 429, timeouts, resets) are retried first (D-61).
        def once() -> bytes:
            with urllib.request.urlopen(self._request(path), timeout=timeout) as resp:  # noqa: S310 - https API
                return resp.read()

        return self._retry.call(once)
