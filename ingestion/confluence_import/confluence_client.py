"""Stdlib-only Confluence Cloud REST v2 client (urllib - same no-Docker/no-bundling rule as the
GitLab client). Read-only:

- ``space_id``: ``GET /wiki/api/v2/spaces?keys=<key>`` (once per space; the adapter keeps the id);
- ``list_space``: ``GET /wiki/api/v2/spaces/<id>/pages?status=current&limit=250``, no bodies,
  following the cursor in the ``Link`` header; never a partial set (raises ``ListingUnavailable``).
  Then the space's labels, ``GET /wiki/api/v2/spaces/<id>/content/labels`` (1 call), and, only
  when a ``deprecated`` label is in use there, ``GET /wiki/api/v2/labels/<label id>/pages?space-id=<id>``
  (1 more): each listed page carries its ``deprecated`` label, because adding a label does not
  bump the page version. The v2 page listing has no ``include-labels`` parameter (checked
  against the v2 OpenAPI spec, 2026-11-18). Scopes: ``read:space:confluence``, ``read:page:confluence``;
- ``read_page``: ``GET /wiki/api/v2/pages/<id>?body-format=export_view&include-labels=true`` (labels
  give the ``deprecated`` flag). ``export_view`` is the rendered HTML, read from
  ``body.export_view.value``. Only the single-page read accepts it; the listings above read no
  bodies.

Base URL, either form, with Basic auth (email + API token):
- the site, ``https://<site>.atlassian.net`` (a trailing ``/wiki`` is tolerated);
- the API gateway, ``https://api.atlassian.com/ex/confluence/<cloudId>``, for a scoped token.

[VERIFY at first live run]: Basic auth with a scoped service-account token on the gateway form;
the ``Link`` header path form on the gateway; ``_links.base`` on a page read (the site URL used
for citations); that adding a label does not bump the page version (the label listing above
covers either case); that ``content/labels`` returns global labels such as ``deprecated``.
"""
from __future__ import annotations

from dataclasses import replace

import base64
import logging
import re
import urllib.parse

from common.engine import ListingUnavailable
from common.http import READ_ERRORS, get_json, validated_https_base
from common.retry import RetryPolicy

from .models import ConfluencePage, PageSummary

log = logging.getLogger(__name__)

_PAGE_LIMIT = 250  # the v2 maximum per listing page
_MAX_PAGES = 100_000  # loop guard: a runaway pagination bug must not spin forever
# A malformed listing raises RuntimeError below; it is a read failure like any other.
_READ_ERRORS = READ_ERRORS + (RuntimeError,)
_NEXT_LINK = re.compile(r'<([^>]+)>\s*;\s*rel="?next"?')


def _require_results(payload: dict, what: str) -> list:
    """A listing response without a well-formed `results` list is MALFORMED, not empty. Treating
    it as empty would silently produce a partial listing and mark real pages removed (the request is refused)."""
    results = payload.get("results")
    if not isinstance(results, list):
        raise RuntimeError(f"malformed Confluence response for {what}: missing 'results' list")
    return results


class ConfluenceHttpSource:
    """ConfluenceSource over the REST v2 API, read-only, for the allowlisted spaces (ADR-0010)."""

    def __init__(
        self, *, base_url: str, email: str, api_token: str, spaces: list[str], retry: RetryPolicy | None = None
    ) -> None:
        self._retry = retry or RetryPolicy()  # one policy per run: it holds the run's retry budget
        if not spaces:
            raise ValueError("Confluence import requires at least one allowlisted space (ADR-0010: closed by default)")
        base = base_url.rstrip("/")
        # Tolerate a base URL configured WITH the /wiki suffix - paths below add /wiki themselves,
        # and a double /wiki/wiki 404s every call.
        if base.endswith("/wiki"):
            base = base[: -len("/wiki")]
        parsed = validated_https_base(base, "CONFLUENCE_BASE_URL")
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
            raise ListingUnavailable(str(exc)) from exc

    def list_space(self, space: str, space_id: str) -> list[PageSummary]:
        """Every current page of one space, without bodies, each with its ``deprecated`` label, or
        raise: never a partial set."""
        pages: list[PageSummary] = []
        url: str | None = None
        for _ in range(_MAX_PAGES // _PAGE_LIMIT):
            batch, url = self.list_space_page(space, space_id, url)
            pages.extend(batch)
            if url is None:
                deprecated = self.deprecated_ids(space, space_id)
                return [replace(p, deprecated=p.page_id in deprecated) for p in pages]
        raise ListingUnavailable(f"space {space} exceeded the pagination guard ({_MAX_PAGES} pages); refusing a partial listing")

    def list_space_page(self, space: str, space_id: str, url: str | None) -> tuple[list[PageSummary], str | None]:
        """1 page of the space's current pages (no labels) and the cursor URL of the next page (None when done).
        ``url`` None starts the listing; a saved cursor URL resumes it (spec 3.1)."""
        sid = urllib.parse.quote(space_id, safe="")
        query = urllib.parse.urlencode({"status": "current", "limit": _PAGE_LIMIT})
        try:
            payload, headers = self._get_json(url or f"{self._base}/wiki/api/v2/spaces/{sid}/pages?{query}")
            items = _require_results(payload, f"space {space}")
            return [
                PageSummary(space=space, page_id=str(item["id"]), version=int(item["version"]["number"]),
                            parent_id=str(item.get("parentId") or ""), title=str(item.get("title", "")))
                for item in items
            ], self._next(headers.get("Link"))
        except _READ_ERRORS as exc:
            log.error("cannot list Confluence space %s after retries: %s", space, exc)
            raise ListingUnavailable(str(exc)) from exc

    def deprecated_ids(self, space: str, space_id: str) -> frozenset[str]:
        """The ids of the space's pages labelled ``deprecated`` (D-101), or raise ``ListingUnavailable``."""
        try:
            return self._deprecated_ids(space, urllib.parse.quote(space_id, safe=""))
        except _READ_ERRORS as exc:
            log.error("cannot list Confluence space %s after retries: %s", space, exc)
            raise ListingUnavailable(str(exc)) from exc

    def _deprecated_ids(self, space: str, sid: str) -> frozenset[str]:
        """The ids of the space's pages labelled ``deprecated``: the space's content labels
        (1 call), then that label's pages in the space (1 more call, only when the label is used)."""
        limit = urllib.parse.urlencode({"limit": _PAGE_LIMIT})
        labels = self._all(f"{self._base}/wiki/api/v2/spaces/{sid}/content/labels?{limit}", f"labels of space {space}")
        ids = [str(lbl["id"]) for lbl in labels if str(lbl.get("name", "")).lower() == "deprecated"]
        pages: set[str] = set()
        for label_id in ids:
            query = urllib.parse.urlencode({"space-id": sid, "limit": _PAGE_LIMIT})
            url = f"{self._base}/wiki/api/v2/labels/{urllib.parse.quote(label_id, safe='')}/pages?{query}"
            pages |= {str(item["id"]) for item in self._all(url, f"deprecated pages of space {space}")}
        return frozenset(pages)

    def _all(self, url: str | None, what: str) -> list:
        """Every result of a paginated v2 listing, following the ``Link`` header, or raise."""
        items: list = []
        for _ in range(_MAX_PAGES // _PAGE_LIMIT):
            payload, headers = self._get_json(url)
            items.extend(_require_results(payload, what))
            url = self._next(headers.get("Link"))
            if url is None:
                return items
        # Loop guard exhausted mid-pagination: the listing is INCOMPLETE. Returning it would
        # mark every page beyond the guard removed - refuse the request instead.
        raise RuntimeError(f"{what} exceeded the pagination guard ({_MAX_PAGES} pages); refusing a partial listing")

    def read_page(self, page: PageSummary) -> ConfluencePage | None:
        query = urllib.parse.urlencode({"body-format": "export_view", "include-labels": "true"})
        try:
            item, _ = self._get_json(
                f"{self._base}/wiki/api/v2/pages/{urllib.parse.quote(page.page_id, safe='')}?{query}"
            )
            body = item["body"]["export_view"]["value"]
            if not isinstance(body, str):
                raise ValueError(f"page {page.page_id} has no export_view body")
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
        # Transient errors (5xx, 429, timeouts, resets) are retried first.
        return get_json(url, {"Authorization": f"Basic {self._auth}"}, self._retry)
