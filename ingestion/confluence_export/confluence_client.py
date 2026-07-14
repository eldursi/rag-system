"""Stdlib-only Confluence Cloud REST client (urllib — same no-Docker/no-bundling rule as the
GitLab client). Read-only. Fail-closed: ANY listing failure raises, so the sync aborts before
tombstoning (an API hiccup must never mass-delete the corpus).

[VERIFY at first live run — docs/10 slice]: pagination against the real tenant, attachment
download redirects, and whether the selected spaces need extra expansions. Auth is Confluence
Cloud Basic auth (email + API token).
"""
from __future__ import annotations

import base64
import json
import urllib.parse
import urllib.request

from .models import ConfluenceAttachment, ConfluencePage

_PAGE_LIMIT = 50
_MAX_PAGES = 10_000  # loop guard: a runaway pagination bug must not spin forever


class ConfluenceHttpSource:
    def __init__(self, *, base_url: str, email: str, api_token: str, spaces: list[str]) -> None:
        if not spaces:
            raise ValueError("Confluence export requires at least one allowlisted space (ADR-0010: closed by default)")
        self._base = base_url.rstrip("/")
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
                        "expand": "body.storage,version",
                        "limit": _PAGE_LIMIT,
                        "start": start,
                    }
                )
                payload = self._get_json(f"/wiki/rest/api/content?{params}")
                results = payload.get("results", [])
                for item in results:
                    web = ((item.get("_links") or {}).get("webui")) or ""
                    pages.append(
                        ConfluencePage(
                            space=space,
                            page_id=str(item["id"]),
                            title=str(item.get("title", "")),
                            version=int(((item.get("version") or {}).get("number")) or 0),
                            url=f"{self._base}/wiki{web}" if web else f"{self._base}/wiki/pages/{item['id']}",
                            body_html=str((((item.get("body") or {}).get("storage") or {}).get("value")) or ""),
                        )
                    )
                if len(results) < _PAGE_LIMIT:
                    break
                start += _PAGE_LIMIT
        return pages

    def list_attachments(self, page: ConfluencePage) -> list[ConfluenceAttachment]:
        attachments: list[ConfluenceAttachment] = []
        start = 0
        for _ in range(_MAX_PAGES // _PAGE_LIMIT):
            params = urllib.parse.urlencode({"expand": "version", "limit": _PAGE_LIMIT, "start": start})
            payload = self._get_json(f"/wiki/rest/api/content/{page.page_id}/child/attachment?{params}")
            results = payload.get("results", [])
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
        with urllib.request.urlopen(self._request(path), timeout=30) as resp:  # noqa: S310 - https API
            return json.loads(resp.read().decode("utf-8"))

    def _get_bytes(self, path: str) -> bytes:
        with urllib.request.urlopen(self._request(path), timeout=60) as resp:  # noqa: S310 - https API
            return resp.read()
