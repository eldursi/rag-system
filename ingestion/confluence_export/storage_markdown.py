"""Confluence storage format (XHTML) -> Markdown (ticket 44, D-62). Standard library only.

Two passes: ``HTMLParser`` builds a small element tree, then a renderer walks it. Headings become
``#`` levels, tables Markdown tables, ``pre`` and the code macro fenced blocks, links
``[text](url)``, lists lists. The macro policy (spec "Confluence conversion"):

* code / noformat -> fenced block with the ``language`` parameter;
* expand, info, note, warning, tip, panel -> ``Label: title`` then the body;
* include, excerpt-include, jira, status, attachment macros and user mentions -> a placeholder such
  as ``[jira: PAY-123]``, because their content is not in the page body;
* anything else -> ``[macro: name]`` plus its body. No macro body is dropped silently.

The output must be deterministic: the content SHA gates rewrites (invariant I1), so the same
storage format must always give the same bytes.
"""
from __future__ import annotations

import html
import re
from html.parser import HTMLParser
from urllib.parse import quote, quote_plus, urlsplit

_VOID = {"br", "hr", "img", "col", "input", "meta", "link", "area", "base", "wbr", "source"}
_SKIP = {"style", "script", "ac:parameter", "ac:placeholder", "colgroup", "ac:task-id", "ac:task-uuid"}
_CONTAINERS = {
    "p", "div", "section", "article", "header", "footer", "main", "aside", "center",
    "ac:layout", "ac:layout-section", "ac:layout-cell", "ac:rich-text-body", "ac:task-body",
}
_LABELS = {"expand": "Expand", "info": "Info", "note": "Note", "warning": "Warning", "tip": "Tip", "panel": "Panel"}
_ATTACHMENT_MACROS = {"view-file", "viewfile", "viewpdf", "viewdoc", "viewppt", "viewxls", "multimedia"}
_CDATA = re.compile(r"<!\[CDATA\[(.*?)\]\]>", re.DOTALL)


class _Node:
    __slots__ = ("tag", "attrs", "children")

    def __init__(self, tag: str, attrs: dict[str, str]) -> None:
        self.tag = tag
        self.attrs = attrs
        self.children: list[_Node | str] = []

    def child(self, tag: str) -> _Node | None:
        return next((c for c in self.children if isinstance(c, _Node) and c.tag == tag), None)

    def find(self, tag: str) -> _Node | None:
        for c in self.children:
            if isinstance(c, _Node):
                hit = c if c.tag == tag else c.find(tag)
                if hit is not None:
                    return hit
        return None

    def raw_text(self) -> str:
        return "".join(c if isinstance(c, str) else c.raw_text() for c in self.children)


class _TreeBuilder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Node("#root", {})
        self._stack = [self.root]

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        node = _Node(tag, {k: v or "" for k, v in attrs})
        self._stack[-1].children.append(node)
        if tag not in _VOID:
            self._stack.append(node)

    def handle_startendtag(self, tag: str, attrs) -> None:  # noqa: ANN001
        self._stack[-1].children.append(_Node(tag, {k: v or "" for k, v in attrs}))

    def handle_endtag(self, tag: str) -> None:
        # Tolerate stray or unclosed tags: close up to the nearest matching open element.
        for i in range(len(self._stack) - 1, 0, -1):
            if self._stack[i].tag == tag:
                del self._stack[i:]
                return

    def handle_data(self, data: str) -> None:
        self._stack[-1].children.append(data)


def _parse(storage: str) -> _Node:
    # CDATA (code-macro bodies, plain-text link bodies) becomes escaped text before parsing, so the
    # parser treats it as data whatever its HTML-version rules for CDATA sections are.
    builder = _TreeBuilder()
    builder.feed(_CDATA.sub(lambda m: html.escape(m.group(1), quote=False), storage))
    builder.close()
    return builder.root


# -- rendering ---------------------------------------------------------------------------------
# A node renders to a list of items: (True, block) or (False, inline text). A container merges runs
# of inline text into paragraphs and keeps blocks as they are; blocks are joined by a blank line.

class _Renderer:
    def __init__(self, wiki_base: str, space: str) -> None:
        self._wiki = wiki_base
        self._space = space

    def blocks(self, children: list[_Node | str]) -> list[str]:
        out: list[str] = []
        run: list[str] = []

        def flush() -> None:
            text = _paragraph("".join(run))
            if text:
                out.append(text)
            run.clear()

        for is_block, text in self._items_of(children):
            if is_block:
                flush()
                out.append(text)
            else:
                run.append(text)
        flush()
        return out

    def flat(self, children: list[_Node | str]) -> str:
        """Single-line text: for headings, table cells and link text."""
        return " ".join(" ".join(b.split()) for b in self.blocks(children))

    def _items_of(self, children: list[_Node | str]) -> list[tuple[bool, str]]:
        items: list[tuple[bool, str]] = []
        for c in children:
            if isinstance(c, str):
                items.append((False, re.sub(r"\s+", " ", c)))
            else:
                items.extend(self._items(c))
        return items

    def _items(self, node: _Node) -> list[tuple[bool, str]]:  # noqa: PLR0911, PLR0912
        tag = node.tag
        if tag in _SKIP:
            return []
        if len(tag) == 2 and tag[0] == "h" and tag[1] in "123456":
            text = self.flat(node.children)
            return [(True, f"{'#' * int(tag[1])} {text}")] if text else []
        if tag in _CONTAINERS:
            return [(True, b) for b in self.blocks(node.children)]
        if tag in ("ul", "ol"):
            text = self._list(node)
            return [(True, text)] if text else []
        if tag == "table":
            text = self._table(node)
            return [(True, text)] if text else []
        if tag == "pre":
            return [(True, _fence(node.raw_text(), ""))]
        if tag == "blockquote":
            return [(True, "\n".join(f"> {line}" for b in self.blocks(node.children) for line in b.split("\n")))]
        if tag == "hr":
            return [(True, "---")]
        if tag == "br":
            return [(False, "\n")]
        if tag == "code":
            text = " ".join(node.raw_text().split())
            return [(False, f"`{text}`")] if text else []
        if tag == "a":
            text, href = self.flat(node.children), node.attrs.get("href", "")
            return [(False, _link(text or href, href) if href else text)]
        if tag == "img":
            return [(False, f"[image: {node.attrs.get('alt') or node.attrs.get('src') or 'image'}]")]
        if tag == "ac:image":
            att, url = node.find("ri:attachment"), node.find("ri:url")
            name = (att.attrs.get("ri:filename") if att else None) or (url.attrs.get("ri:value") if url else None)
            return [(False, f"[image: {name or 'image'}]")]
        if tag == "ri:attachment":
            return [(False, f"[attachment: {node.attrs.get('ri:filename') or 'attachment'}]")]
        if tag == "ac:link":
            return [(False, self._ac_link(node))]
        if tag in ("ac:structured-macro", "ac:macro"):
            return self._macro(node)
        if tag == "ac:task-list":
            return [(True, self._tasks(node))]
        if tag == "time":
            return [(False, node.attrs.get("datetime", ""))]
        # Inline formatting and anything unrecognised: keep the children's content.
        return self._items_of(node.children)

    def _list(self, node: _Node) -> str:
        lines: list[str] = []
        number = 0
        for li in node.children:
            if not isinstance(li, _Node) or li.tag != "li":
                continue
            number += 1
            marker = f"{number}. " if node.tag == "ol" else "- "
            body = "\n".join(self.blocks(li.children)).split("\n")
            lines.append(marker + body[0])
            lines.extend((" " * len(marker) + line) if line else "" for line in body[1:])
        return "\n".join(lines)

    def _table(self, node: _Node) -> str:
        rows: list[list[str]] = []

        def collect(n: _Node) -> None:
            for c in n.children:
                if not isinstance(c, _Node):
                    continue
                if c.tag == "tr":
                    cells = [c2 for c2 in c.children if isinstance(c2, _Node) and c2.tag in ("th", "td")]
                    rows.append([self.flat(cell.children).replace("|", "\\|") for cell in cells])
                elif c.tag in ("thead", "tbody", "tfoot"):
                    collect(c)

        collect(node)
        if not rows:
            return ""
        width = max(len(r) for r in rows) or 1
        rows = [r + [""] * (width - len(r)) for r in rows]
        lines = ["| " + " | ".join(rows[0]) + " |", "| " + " | ".join(["---"] * width) + " |"]
        lines.extend("| " + " | ".join(r) + " |" for r in rows[1:])
        return "\n".join(lines)

    def _tasks(self, node: _Node) -> str:
        lines = []
        for task in node.children:
            if isinstance(task, _Node) and task.tag == "ac:task":
                status = task.child("ac:task-status")
                done = status is not None and status.raw_text().strip() == "complete"
                body = task.child("ac:task-body")
                lines.append(f"- [{'x' if done else ' '}] {self.flat(body.children) if body else ''}".rstrip())
        return "\n".join(lines)

    def _page_url(self, page: _Node) -> str:
        content_id = page.attrs.get("ri:content-id")
        if content_id:
            return f"{self._wiki}/pages/viewpage.action?pageId={quote(content_id)}"
        space = page.attrs.get("ri:space-key") or self._space
        return f"{self._wiki}/display/{quote(space)}/{quote_plus(page.attrs.get('ri:content-title', ''))}"

    def _ac_link(self, node: _Node) -> str:
        plain, rich = node.child("ac:plain-text-link-body"), node.child("ac:link-body")
        text = " ".join(plain.raw_text().split()) if plain else (self.flat(rich.children) if rich else "")
        user = node.child("ri:user")
        if user is not None:
            who = user.attrs.get("ri:account-id") or user.attrs.get("ri:userkey") or user.attrs.get("ri:username")
            return f"[user: {who or text or 'unknown'}]"
        att = node.child("ri:attachment")
        if att is not None:
            return f"[attachment: {att.attrs.get('ri:filename') or text or 'attachment'}]"
        page = node.child("ri:page")
        if page is not None and (page.attrs.get("ri:content-title") or page.attrs.get("ri:content-id")):
            return _link(text or page.attrs.get("ri:content-title") or page.attrs["ri:content-id"], self._page_url(page))
        space = node.child("ri:space")
        if space is not None and space.attrs.get("ri:space-key"):
            key = space.attrs["ri:space-key"]
            return _link(text or key, f"{self._wiki}/spaces/{quote(key)}")
        return text

    def _macro(self, node: _Node) -> list[tuple[bool, str]]:
        name = node.attrs.get("ac:name", "").lower()
        params = {
            c.attrs.get("ac:name", ""): c for c in node.children if isinstance(c, _Node) and c.tag == "ac:parameter"
        }

        def param(key: str) -> str:
            p = params.get(key)
            return " ".join(p.raw_text().split()) if p is not None else ""

        def page_title() -> str:
            for p in params.values():
                page = p.find("ri:page")
                if page is not None:
                    return page.attrs.get("ri:content-title") or page.attrs.get("ri:content-id", "")
            return param("")

        plain, rich = node.child("ac:plain-text-body"), node.child("ac:rich-text-body")
        if name in ("code", "noformat"):
            body = plain.raw_text() if plain is not None else "\n".join(self.blocks(rich.children)) if rich else ""
            return [(True, _fence(body, param("language") if name == "code" else ""))]
        if name in _LABELS:
            title = param("title")
            label = f"{_LABELS[name]}: {title}" if title else f"{_LABELS[name]}:"
            return [(True, label)] + [(True, b) for b in self._body(plain, rich)]
        if name in ("include", "excerpt-include"):
            return [(False, f"[{name}: {page_title() or 'unknown'}]")]
        if name in ("jira", "jiraissues"):
            return [(False, f"[jira: {param('key') or param('jqlQuery') or param('') or 'unknown'}]")]
        if name == "status":
            return [(False, f"[status: {param('title') or param('colour') or 'unknown'}]")]
        if name == "attachments":
            return [(False, "[attachments]")]
        if name in _ATTACHMENT_MACROS:
            att = next((p.find("ri:attachment") for p in params.values() if p.find("ri:attachment")), None)
            return [(False, f"[attachment: {(att.attrs.get('ri:filename') if att else '') or param('name') or 'unknown'}]")]
        body = self._body(plain, rich)
        if not body:
            return [(False, f"[macro: {name or 'unknown'}]")]
        return [(True, f"[macro: {name or 'unknown'}]")] + [(True, b) for b in body]

    def _body(self, plain: _Node | None, rich: _Node | None) -> list[str]:
        out = []
        if plain is not None:
            text = _code_text(plain.raw_text())
            if text.strip():
                out.append(text)
        if rich is not None:
            out.extend(self.blocks(rich.children))
        return out


def _paragraph(text: str) -> str:
    lines = (" ".join(line.split()) for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


def _code_text(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")


def _fence(text: str, language: str) -> str:
    body = _code_text(text)
    longest = max((len(m) for m in re.findall(r"`+", body)), default=0)
    fence = "`" * max(3, longest + 1)
    return f"{fence}{' '.join(language.split())}\n{body}\n{fence}"


def _link(text: str, url: str) -> str:
    target = f"<{url}>" if any(ch in url for ch in " ()") else url
    return f"[{text}]({target})"


def wiki_base(page_url: str) -> str:
    """``https://host/wiki`` from a page's web UI URL (``{base}/wiki/spaces/...``)."""
    marker = page_url.find("/wiki/")
    if marker != -1:
        return page_url[: marker + len("/wiki")]
    parts = urlsplit(page_url)
    return f"{parts.scheme}://{parts.netloc}/wiki"


def storage_to_markdown(storage: str, *, page_url: str, space: str) -> str:
    """Markdown body for one page's storage format; blocks are separated by a blank line."""
    return "\n\n".join(_Renderer(wiki_base(page_url), space).blocks(_parse(storage).children))
