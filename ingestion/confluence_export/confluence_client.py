"""Stdlib-only Confluence Cloud REST v2 client (urllib - same no-Docker/no-bundling rule as the
GitLab client). Read-only (ticket 18, D-77):

- ``space_id``: ``GET /wiki/api/v2/spaces?keys=<key>`` (once per space; the adapter keeps the id);
- ``list_space``: ``GET /wiki/api/v2/spaces/<id>/pages?status=current&limit=250``, no bodies,
  following the cursor in the ``Link`` header; never a partial set (raises ``SpaceUnreadable``);
- ``read_page``: ``GET /wiki/api/v2/pages/<id>?body-format=storage&include-labels=true`` (labels
  give the ``deprecated`` flag).

Base URL, either form, with Basic auth (email + API token):
- the site, ``https://<site>.atlassian.net`` (a trailing ``/wiki`` is tolerated);
- the API gateway, ``https://api.atlassian.com/ex/confluence/<cloudId>``, for a scoped token.

[VERIFY at first live run]: Basic auth with a scoped service-account token on the gateway form;
the ``Link`` header path form on the gateway; ``_links.base`` on a page read (the site URL used
for citations); that adding a label does not bump the page version (a label-only change is not
seen until the page's next edit).
"""
from __future__ import annotations

import base64
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request

from common.retry import RetryPolicy

from .models import ConfluencePage, PageSummary, SpaceUnreadable

log = logging.getLogger(__name__)

_PAGE_LIMIT = 250  # the v2 maximum per listing page
_MAX_PAGES = 100_000  # loop guard: a runaway pagination bug must not spin forever
_TIMEOUT_SECONDS = 30
_READ_ERRORS = (urllib.error.URLError, OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError)
_NEXT_LINK = re.compile(r'<([^>]+)>\s*;\s*rel="?next"?')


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
        parsed = urllib.parse.urlparse(base)
        if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.query or parsed.fragment:
            raise ValueError(f"CONFLUENCE_BASE_URL must be a plain https URL, got {base_url!r}")
        self._base = base
        self._origin = f"{parsed.scheme}://{parsed.netloc}"
        self._base_path = parsed.path  # "" for a site, "/ex/confluence/<cloudId>" for the gateway
        self._auth = base64.b64encode(f"{email}:{api_token}".encode("utf-8")).decode("ascii")
        self.spaces = tuple(spaces)

    # -- ConfluenceSource protocol -------------------------------------------------------------
    def space_id(self, space: str) -> str:
        try:
            payload, _ = self._get_json(f"{self._base}/wiki/api/v2/spaces?{urllib.parse.urlencode({'keys': space})}")
            results = _require_results(payload, f"space {space}")
            if len(results) != 1:
                raise RuntimeError(f"space key {space} matched {len(results)} spaces")
            return str(results[0]["id"])
        except _READ_ERRORS as exc:
            log.error("cannot resolve Confluence space %s after retries: %s", space, exc)
            raise SpaceUnreadable(str(exc)) from exc

    def list_space(self, space: str, space_id: str) -> list[PageSummary]:
        """Every current page of one space, without bodies, or raise: never a partial set."""
        pages: list[PageSummary] = []
        query = urllib.parse.urlencode({"status": "current", "limit": _PAGE_LIMIT})
        url: str | None = f"{self._base}/wiki/api/v2/spaces/{urllib.parse.quote(space_id, safe='')}/pages?{query}"
        try:
            for _ in range(_MAX_PAGES // _PAGE_LIMIT):
                payload, headers = self._get_json(url)
                for item in _require_results(payload, f"page listing for space {space}"):
                    pages.append(PageSummary(
                        space=space,
                        page_id=str(item["id"]),
                        version=int(item["version"]["number"]),
                        parent_id=str(item.get("parentId") or ""),
                        title=str(item.get("title", "")),
                    ))
                url = self._next(headers.get("Link"))
                if url is None:
                    return pages
            # Loop guard exhausted mid-pagination: the listing is INCOMPLETE. Returning it
            # would tombstone every page beyond the guard - fail closed instead (Codex #4).
            raise RuntimeError(f"space {space} exceeded the pagination guard ({_MAX_PAGES} pages); refusing a partial listing")
        except _READ_ERRORS as exc:
            log.error("cannot list Confluence space %s after retries: %s", space, exc)
            raise SpaceUnreadable(str(exc)) from exc

    def read_page(self, page: PageSummary) -> ConfluencePage | None:
        query = urllib.parse.urlencode({"body-format": "storage", "include-labels": "true"})
        try:
            item, _ = self._get_json(
                f"{self._base}/wiki/api/v2/pages/{urllib.parse.quote(page.page_id, safe='')}?{query}"
            )
            body = item["body"]["storage"]["value"]
            if not isinstance(body, str):
                raise ValueError(f"page {page.page_id} has no storage body")
            version = item.get("version") or {}
            links = item.get("_links") or {}
            labels = ((item.get("labels") or {}).get("results")) or []
            site = str(links.get("base") or f"{self._base}/wiki")
            web = str(links.get("webui") or f"/pages/{page.page_id}")
            return ConfluencePage(
                space=page.space,
                page_id=page.page_id,
                title=str(item.get("title", page.title)),
                version=int(version.get("number") or page.version),
                url=f"{site}{web}",
                body_html=body,
                updated_at=str(version.get("createdAt") or ""),
                deprecated=any(str((lbl or {}).get("name", "")).lower() == "deprecated" for lbl in labels),
                parent_id=str(item.get("parentId") or ""),
            )
        except _READ_ERRORS:
            # One unreadable page is unread: its object is kept and the run is incomplete.
            log.exception("failed to read Confluence page %s; preserving prior state", page.page_id)
            return None

    # -- HTTP ------------------------------------------------------------------------------------
    def _next(self, link_header: str | None) -> str | None:
        """The absolute URL of the ``rel="next"`` link, or None on the last page. The link is
        relative to the site (``/wiki/api/v2/...``) or, on the gateway, may carry its path."""
        match = _NEXT_LINK.search(link_header or "")
        if not match:
            return None
        link = match.group(1)
        if link.startswith("https://"):
            if urllib.parse.urlparse(link).netloc != urllib.parse.urlparse(self._origin).netloc:
                raise RuntimeError(f"next link leaves the Confluence host: {link}")
            return link
        if self._base_path and link.startswith(self._base_path + "/"):
            return f"{self._origin}{link}"
        return f"{self._base}{link}"

    def _get_json(self, url: str):
        # Transient errors (5xx, 429, timeouts, resets) are retried first (D-61).
        def once():
            req = urllib.request.Request(url, headers={"Authorization": f"Basic {self._auth}", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=_TIMEOUT_SECONDS) as resp:  # noqa: S310 - validated https base
                return json.loads(resp.read().decode("utf-8")), resp.headers

        return self._retry.call(once)
